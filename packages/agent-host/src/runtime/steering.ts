import type { AgentSourceMessage } from "@substrate/contracts/agent-work";
import type { HostItem, HostReconcileResult } from "@substrate/contracts/agent-work/control";
import { harnessCodesWithClassification } from "@substrate/contracts/harness-runtime";

import type { SteerReport } from "../ports.ts";
import { envelopeItems, localTime, renderEnvelope } from "../turns/envelope.ts";
import type { LiveTurn, RuntimeContext } from "./context.ts";
import { classifyFailure } from "./failures.ts";
import type { InputReceipts } from "./input-receipts.ts";
import { MemoryBudget, MemoryBudgetError } from "./memory/budget.ts";
import { createScopedMemory } from "./memory/memory.ts";
import { inaccessibleItems, sourceRequest } from "./source-check.ts";
import type { TurnExecutor } from "./turn-executor.ts";

const undeliveredSteerCodes = harnessCodesWithClassification("undelivered");

const wrapUpNote = "Your owner is waiting. Wrap up and hand off.";

export function createSteering(
  context: RuntimeContext,
  executor: TurnExecutor,
  receipts: InputReceipts,
) {
  const org = context.organizationId;

  async function reportSteer(state: LiveTurn, itemId: string, result: SteerReport) {
    if (result === "undelivered") state.steered.delete(itemId);
    await receipts.record(state, { kind: "item", id: itemId, result });
  }

  async function steerInput(state: LiveTurn, itemId: string, text: string) {
    if (!context.transportAvailable() || state.stopping || state.released) {
      await reportSteer(state, itemId, "undelivered");
      return false;
    }
    try {
      await context.harness.execute({
        type: "steer",
        organizationId: org,
        sessionId: state.sessionId,
        turnId: state.turnId,
        inputId: itemId,
        text,
      });
    } catch (error) {
      const code = classifyFailure(error).code;
      context.log("Could not add a message to the live turn.");
      await reportSteer(
        state,
        itemId,
        code !== undefined && undeliveredSteerCodes.has(code) ? "undelivered" : "uncertain",
      );
      return false;
    }
    await executor.append(state, [{ kind: "input_submitted", data: { inputId: itemId } }]);
    await reportSteer(state, itemId, "delivered");
    return true;
  }

  /** The thread messages a steered item added, so that the next turn does not add them again. */
  async function sawThreadMessages(state: LiveTurn, messages: AgentSourceMessage[]) {
    if (state.isolated || state.session.kind !== "thread") return;
    for (const message of messages)
      await context.store.nativeSessions.advanceThreadCursor(
        org,
        state.sessionId,
        message.createdAt,
        context.now(),
      );
  }

  async function deliver(state: LiveTurn, items: HostItem[]) {
    for (const item of items) state.steered.add(item.id);
    let messages: Map<string, AgentSourceMessage>;
    let hidden: Set<string>;
    try {
      const sources = await context.server.sources(org, sourceRequest(items));
      messages = new Map(sources.messages.map((message) => [message.id, message]));
      hidden = new Set(inaccessibleItems(items, sources).map((item) => item.id));
    } catch {
      context.log("Could not add a message to the live turn.");
      for (const item of items) await reportSteer(state, item.id, "undelivered");
      return;
    }
    const native = await context.store.nativeSessions.get(org, state.sessionId);
    try {
      new MemoryBudget(native?.prefix ?? "");
    } catch (error) {
      if (!(error instanceof MemoryBudgetError)) throw error;
      context.log(error.message);
      for (const item of items) await reportSteer(state, item.id, "undelivered");
      return;
    }
    for (const item of items) {
      if (!state.isolated && item.source === "record_event") {
        await reportSteer(state, item.id, "undelivered");
        continue;
      }
      const budget = new MemoryBudget(native?.prefix ?? "");
      const scopedMemory = createScopedMemory(
        context,
        state.userAgentId,
        budget,
        state.isolated && !!state.session.destination,
      );
      const rendered = hidden.has(item.id)
        ? []
        : envelopeItems(item, { sessionKind: state.session.kind, messages });
      if (!rendered.length) {
        await reportSteer(state, item.id, "inaccessible");
        continue;
      }
      const enriched =
        state.session.kind === "memory"
          ? rendered
          : await Promise.all(rendered.map((entry) => scopedMemory(item, entry)));
      const text = renderEnvelope({
        time: new Date(context.now()).toISOString(),
        local: localTime(context.now()),
        session: state.session.kind,
        kind: state.kind,
        attempt: state.attempt,
        changes: budget.notice() ? [budget.notice()] : [],
        items: enriched,
        resume: null,
      });
      if (await steerInput(state, item.id, text))
        await sawThreadMessages(
          state,
          rendered.flatMap((entry) => {
            const message = entry.messageId ? messages.get(entry.messageId) : undefined;
            return message ? [message] : [];
          }),
        );
    }
  }

  async function wrapUp(state: LiveTurn) {
    if (!context.transportAvailable() || state.stopping || state.released) return;
    if (state.kind !== "unattended" || state.wrappedUp || !state.capabilities.steer) return;
    state.wrappedUp = true;
    await context.harness
      .execute({
        type: "steer",
        organizationId: org,
        sessionId: state.sessionId,
        turnId: state.turnId,
        inputId: crypto.randomUUID(),
        text: wrapUpNote,
      })
      .catch(() => {});
    await executor.append(state, [{ kind: "note", data: { text: wrapUpNote } }]);
    await executor.progress(state, { attempt: state.attempt, wrappedUp: true });
  }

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
                harnessCanSteer: state.capabilities.steer,
                awaitingRequestIds: [...state.approvals.keys()],
              },
            ]
          : [],
      );
    },
    async dispatch(inputs: HostReconcileResult["inputs"]) {
      // Each turn keeps its input order; independent turns must not wait on its harness.
      const results = await Promise.allSettled(
        inputs.map(async (result) => {
          const state = executor.live.get(result.turnId);
          if (!state || state.attempt !== result.attempt || !running(state)) {
            for (const item of result.items)
              await receipts.record(result, { kind: "item", id: item.id, result: "undelivered" });
            return;
          }
          if (result.items.length) {
            await deliver(state, result.items);
            context.progressed({ turnId: state.turnId });
          }
          if (result.waiting) await wrapUp(state);
        }),
      );
      if (results.some((result) => result.status === "rejected"))
        context.log("Could not deliver input to an agent turn.");
    },
  };
}
