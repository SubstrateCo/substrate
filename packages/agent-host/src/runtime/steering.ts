import type { AgentSourceMessage } from "@substrate/contracts/agent-work";
import type { HostItem, HostReconcileResult } from "@substrate/contracts/agent-work/control";
import {
  harnessCodesWithClassification,
  type HarnessMcpServer,
} from "@substrate/contracts/harness-runtime";

import type { SteerReport } from "../ports.ts";
import { ownerInputSources } from "../tools/memory-sources.ts";
import { envelopeItems, localTime, renderEnvelope } from "../turns/envelope.ts";
import type { LiveTurn, RuntimeContext } from "./context.ts";
import { classifyFailure } from "./failures.ts";
import type { InputReceipts } from "./input-receipts.ts";
import { MemoryBudget, MemoryBudgetError } from "./memory/budget.ts";
import { excludePrivateMemory, prepareMemoryChanges, scopedSnapshot } from "./memory/memory.ts";
import { memoryQuery } from "./memory/relevance.ts";
import { inaccessibleItems, sourceRequest } from "./source-check.ts";
import type { TurnExecutor } from "./turn-executor.ts";
import { runtimeCall, RuntimeWorkError } from "./work.ts";
import { Effect, Exit, Result } from "effect";

const undeliveredSteerCodes = harnessCodesWithClassification("undelivered");

const wrapUpNote = "Your owner is waiting. Wrap up and hand off.";

function sameMcpServers(revisions: LiveTurn["mcpRevisions"], servers: HarnessMcpServer[]) {
  return (
    revisions !== null &&
    revisions.size === servers.length &&
    servers.every(({ id, revision }) => revisions.has(id) && revisions.get(id) === revision)
  );
}

export function createSteering(
  context: RuntimeContext,
  executor: TurnExecutor,
  receipts: InputReceipts,
) {
  const org = context.organizationId;

  const reportSteer = Effect.fnUntraced(function* (
    state: LiveTurn,
    itemId: string,
    result: SteerReport,
  ) {
    if (result === "undelivered") state.steered.delete(itemId);
    yield* receipts.record(state, { kind: "item", id: itemId, result });
  });

  const steerInput = Effect.fn("agentHost.steerInput")(function* (
    state: LiveTurn,
    itemId: string,
    text: string,
    reviewText: string,
  ) {
    const canSend = () => context.transportAvailable() && running(state);
    if (!canSend()) {
      yield* reportSteer(state, itemId, "undelivered");
      return false;
    }
    const recorded = yield* Effect.result(
      executor.append(state, [
        { kind: "input_submitted", data: { inputId: itemId, text: reviewText } },
      ]),
    );
    if (Result.isFailure(recorded) || !canSend()) {
      yield* reportSteer(state, itemId, "undelivered");
      return false;
    }
    const sent = yield* Effect.result(
      state.native.steer({
        inputId: itemId,
        text,
        submissionId: `${state.turnId}:${state.attempt}:${itemId}`,
      }),
    );
    if (Result.isFailure(sent)) {
      const code = classifyFailure(sent.failure).code;
      context.log("Could not add a message to the live turn.");
      yield* reportSteer(
        state,
        itemId,
        code !== undefined && undeliveredSteerCodes.has(code) ? "undelivered" : "uncertain",
      );
      return false;
    }
    yield* reportSteer(state, itemId, "delivered");
    return true;
  });

  /** The thread messages a steered item added, so that the next turn does not add them again. */
  const sawThreadMessages = Effect.fnUntraced(function* (
    state: LiveTurn,
    messages: AgentSourceMessage[],
  ) {
    if (state.isolated || !state.session.origin?.threadId) return;
    if (messages.length)
      yield* runtimeCall(() =>
        context.store.nativeSessions.advanceThreadCursor(
          org,
          state.sessionId,
          messages.map((message) => message.id),
          context.now(),
          state.epoch,
        ),
      );
  });

  const deliver = Effect.fn("agentHost.deliverInput")(function* (
    state: LiveTurn,
    items: HostItem[],
  ) {
    for (const item of items) state.steered.add(item.id);
    // Only check when input arrives. A changed list takes effect when the session reopens.
    const servers = yield* Effect.result(
      runtimeCall(() => context.store.mcpConnections.forAgent(org, state.userAgentId)),
    );
    if (Result.isFailure(servers) || !sameMcpServers(state.mcpRevisions, servers.success)) {
      if (Result.isSuccess(servers)) state.mcpRevisions = null;
      else context.log("Could not check MCP connections for the live turn.");
      for (const item of items) yield* reportSteer(state, item.id, "undelivered");
      return;
    }
    const sources = yield* Effect.result(
      runtimeCall(() => context.server.sources(org, sourceRequest(items))),
    );
    if (Result.isFailure(sources)) {
      context.log("Could not add a message to the live turn.");
      for (const item of items) yield* reportSteer(state, item.id, "undelivered");
      return;
    }
    const messages = new Map(sources.success.messages.map((message) => [message.id, message]));
    const hidden = new Set(inaccessibleItems(items, sources.success).map((item) => item.id));
    const session = yield* Effect.result(
      runtimeCall(() => context.store.nativeSessions.get(org, state.sessionId)),
    );
    if (Result.isFailure(session)) {
      for (const item of items) yield* reportSteer(state, item.id, "undelivered");
      return;
    }
    const native = session.success;
    const prefix = native?.prefix ?? "";
    const initialBudget = yield* Effect.result(
      Effect.try({
        try: () => new MemoryBudget(prefix),
        catch: (cause) => new RuntimeWorkError({ cause }),
      }),
    );
    if (Result.isFailure(initialBudget)) {
      const error = initialBudget.failure.cause;
      if (!(error instanceof MemoryBudgetError)) return yield* initialBudget.failure;
      context.log(error.message);
      for (const item of items) yield* reportSteer(state, item.id, "undelivered");
      return;
    }
    let firstBudget: MemoryBudget | undefined = initialBudget.success;
    for (const item of items) {
      if (!state.isolated && item.source === "record_event") {
        yield* reportSteer(state, item.id, "undelivered");
        continue;
      }
      const budget = firstBudget ?? new MemoryBudget(prefix);
      firstBudget = undefined;
      const excludePrivate = excludePrivateMemory(state.session);
      const rendered = hidden.has(item.id)
        ? []
        : envelopeItems(item, { sessionKind: state.session.kind, messages });
      if (!rendered.length) {
        yield* reportSteer(state, item.id, "inaccessible");
        continue;
      }
      const prepared = yield* Effect.result(
        Effect.gen(function* () {
          if (state.session.kind === "memory") return { memory: null, enriched: rendered };
          const memory =
            native && !state.isolated
              ? yield* prepareMemoryChanges(
                  context,
                  native,
                  undefined,
                  budget,
                  memoryQuery(rendered),
                  excludePrivate,
                )
              : null;
          const scopedMemory = yield* scopedSnapshot(
            context,
            state.userAgentId,
            budget,
            excludePrivate,
          );
          const enriched = yield* Effect.forEach(rendered, (entry) => scopedMemory(item, entry));
          return { memory, enriched };
        }),
      );
      if (Result.isFailure(prepared)) {
        context.log("Could not prepare memory for the live input.");
        yield* reportSteer(state, item.id, "undelivered");
        continue;
      }
      const { memory, enriched } = prepared.success;
      const input = {
        steering: true as const,
        local: localTime(context.now()),
        session: state.session.kind,
        kind: state.kind,
      };
      const text = renderEnvelope({
        ...input,
        changes: [memory, budget.notice()].filter((value): value is string => !!value),
        items: enriched,
      });
      const reviewText = renderEnvelope({ ...input, changes: [], items: rendered });
      if (yield* steerInput(state, item.id, text, reviewText)) {
        for (const [key, sources] of ownerInputSources(
          reviewText,
          state.turnId,
          state.session.kind === "dm",
        ))
          state.ownerInputSources.set(key, sources);
        yield* sawThreadMessages(
          state,
          rendered.flatMap((entry) => {
            const message = entry.messageId ? messages.get(entry.messageId) : undefined;
            return message ? [message] : [];
          }),
        );
      }
    }
  });

  const wrapUp = Effect.fnUntraced(function* (state: LiveTurn) {
    if (!context.transportAvailable() || state.stopping || state.released) return;
    if (state.kind !== "unattended" || state.wrappedUp || !state.capabilities.steer) return;
    const sent = yield* state.native
      .steer({
        inputId: crypto.randomUUID(),
        text: wrapUpNote,
      })
      .pipe(Effect.result);
    if (Result.isFailure(sent)) return;
    state.wrappedUp = true;
    yield* executor.append(state, [{ kind: "note", data: { text: wrapUpNote } }]);
    yield* executor.progress(state, { attempt: state.attempt, wrappedUp: true });
  });

  const running = (state: LiveTurn) =>
    executor.live.get(state.turnId) === state && !state.stopping && !state.released;

  return {
    facts() {
      return [...executor.live.values()].flatMap((state) =>
        running(state)
          ? [
              {
                turnId: state.turnId,
                attempt: state.attempt,
                harnessCanSteer: state.capabilities.steer && state.mcpRevisions !== null,
                awaitingRequestIds: [...state.approvals.keys()],
              },
            ]
          : [],
      );
    },
    dispatch: Effect.fn("agentHost.dispatch")(function* (inputs: HostReconcileResult["inputs"]) {
      // Each turn keeps its input order; independent turns must not wait on its harness.
      const results = yield* Effect.forEach(
        inputs,
        (result) =>
          Effect.exit(
            Effect.gen(function* () {
              const state = executor.live.get(result.turnId);
              if (!state || state.attempt !== result.attempt || !running(state)) {
                for (const item of result.items)
                  yield* receipts.record(result, {
                    kind: "item",
                    id: item.id,
                    result: "undelivered",
                  });
                return;
              }
              if (result.items.length) {
                yield* deliver(state, result.items);
                context.progressed({ turnId: state.turnId });
              }
              if (result.waiting) yield* wrapUp(state);
            }),
          ),
        { concurrency: "unbounded" },
      );
      if (results.some(Exit.isFailure)) context.log("Could not deliver input to an agent turn.");
    }),
  };
}
