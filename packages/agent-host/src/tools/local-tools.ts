import type { LocalToolRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import {
  MemoryCapacityError,
  memoryEntryLengthError,
  type MemoryScope,
} from "@substrate/contracts/agent-work";

import type { LiveTurn, RuntimeContext } from "../runtime/context.ts";
import { excludePrivateMemory } from "../runtime/memory/memory.ts";
import { runtimeCall, runRuntime, RuntimeWorkError } from "../runtime/work.ts";
import { memorySources, resolveMemorySources } from "./memory-sources.ts";
import { searchMemory } from "./search-memory.ts";
import { Effect } from "effect";
import { z } from "zod";

/** What the local tools read of the host. A runner without the full runtime can supply it. */
export type LocalToolContext = Pick<RuntimeContext, "organizationId" | "now" | "progressed"> & {
  store: Pick<RuntimeContext["store"], "memories" | "handoffs">;
};
/** What the local tools read of a live turn, including review write state. */
export type LocalToolTurn = Pick<
  LiveTurn,
  | "turnId"
  | "attempt"
  | "released"
  | "sessionId"
  | "userAgentId"
  | "session"
  | "kind"
  | "epoch"
  | "conversationId"
  | "threadId"
  | "reflection"
  | "ownerInputSources"
> &
  Partial<Pick<LiveTurn, "stopping" | "handoff" | "isolated" | "ownerRecovery" | "items">>;

class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function createLocalTools(
  context: LocalToolContext,
  deps: { executor: { live: ReadonlyMap<string, LocalToolTurn> } },
) {
  function liveTurn(request: LocalToolRequest): LocalToolTurn {
    const live = deps.executor.live.get(request.turn.turnId);
    const sameAttempt = live?.attempt === request.turn.attempt && !live.released && !live.stopping;
    const sameScope =
      live?.sessionId === request.sessionId &&
      live.userAgentId === request.agentId &&
      request.organizationId === context.organizationId;
    if (!live || !sameAttempt || !sameScope)
      throw new ToolError("FORBIDDEN", "This tool call does not belong to a live turn.");
    return live;
  }

  const run = Effect.fn("agentHost.localTool")(function* (request: LocalToolRequest) {
    const live = liveTurn(request);
    const keeper = live.session.kind === "memory";
    const restricted = live.kind === "unattended" || live.isolated;
    const restrictedMemory = restricted && !keeper;
    if (live.handoff && request.tool !== "save_handoff")
      throw new ToolError("FORBIDDEN", "A handoff saves notes only with save_handoff.");
    if (restrictedMemory && request.tool === "save_handoff" && !live.handoff)
      throw new ToolError("FORBIDDEN", "This turn is not a handoff.");
    const origin = {
      turnId: live.turnId,
      conversationId: live.conversationId,
      threadId: live.threadId,
      private: live.session.kind === "dm" || live.reflection?.private === true,
    };
    if (request.tool !== "save_handoff") {
      if (keeper !== (request.tool === "update_memory"))
        throw new ToolError("FORBIDDEN", "This memory tool is not available in this folder.");
      const stored = yield* runtimeCall(() =>
        context.store.memories.list(
          context.organizationId,
          live.userAgentId,
          undefined,
          context.now(),
        ),
      );
      const reviewed = live.items?.flatMap(({ sourceRef }) =>
        sourceRef.source === "subscription_review" ? (sourceRef.subscriptions ?? []) : [],
      );
      const reviewing = live.items?.some(
        ({ sourceRef }) => sourceRef.source === "subscription_review",
      );
      let entries = stored;
      if (reviewing)
        entries = stored.filter(
          (entry) =>
            (entry.scope.kind === "profile" && !entry.originPrivate) ||
            (entry.scope.kind === "subscription" && reviewed?.includes(entry.scope.id)),
        );
      else if (excludePrivateMemory(live.session) || (restrictedMemory && !live.ownerRecovery))
        entries = stored.filter((entry) => !entry.originPrivate);
      liveTurn(request);
      if (request.tool === "search_memory")
        return searchMemory(entries, mcpTools.search_memory.input.parse(request.input));
      const sources =
        live.reflection?.sources ?? new Map([...memorySources(entries), ...live.ownerInputSources]);
      if (!keeper) sources.set(`turn:${live.turnId}`, [{ memoryId: null, ...origin }]);
      const withSources = (operations: Parameters<typeof context.store.memories.apply>[2]) =>
        operations.map((operation) => {
          if (operation.op === "consolidate") {
            if (!keeper) throw new Error("Only memory reviews can consolidate profile rules.");
            return operation;
          }
          const scope =
            operation.op === "add"
              ? operation.scope
              : entries.find((entry) => entry.id === operation.id)?.scope;
          if (
            scope?.kind === "profile" &&
            !operation.sources?.some(
              (source) => source.kind === "input" && sources.has(`input:${source.id}`),
            )
          )
            throw new Error(
              "Profile changes require an owner-authored input shown here. Cite its item ID as {kind: 'input', id}; memory entries and whole transcript turns cannot authorize rule changes.",
            );
          if (operation.op === "remove") {
            resolveMemorySources(operation.sources, sources, false);
            return operation;
          }
          if (
            scope?.kind === "profile" &&
            operation.sources?.some(
              (source) =>
                source.kind === "memory" &&
                entries.find((entry) => entry.id === source.id)?.scope.kind !== "profile",
            )
          )
            throw new Error(
              "Working notes, subscriptions and routines cannot be sources for profile rules. Keep job details in their scope. Save only a lasting preference supported by the owner's input.",
            );
          // Only a review shows turn IDs. Elsewhere a turn source is a guess, and the entry's
          // origin already records the turn that wrote it.
          const named = keeper
            ? operation.sources
            : operation.sources?.filter((source) => source.kind !== "turn");
          const { sources: _, ...rest } = operation;
          const resolved: (typeof operations)[number] = {
            ...rest,
            provenance: resolveMemorySources(named, sources, keeper),
          };
          if (named?.length) resolved.sources = named;
          return resolved;
        });
      const check = (scope: MemoryScope | undefined) => {
        if (!restrictedMemory || scope?.kind === "profile") return;
        const ownSession =
          (scope?.kind === "subscription" || scope?.kind === "routine") &&
          live.session.key === `${scope.kind}:${scope.id}`;
        const scoped =
          ownSession ||
          live.items?.some(
            ({ sourceRef }) =>
              (scope?.kind === "subscription" &&
                sourceRef.source === "subscription_event" &&
                sourceRef.subscriptionId === scope.id) ||
              (scope?.kind === "subscription" &&
                sourceRef.source === "subscription_review" &&
                sourceRef.subscriptions?.includes(scope.id)) ||
              (scope?.kind === "routine" &&
                sourceRef.source === "routine" &&
                sourceRef.routineId === scope.id),
          );
        if (!scoped)
          throw new ToolError(
            "FORBIDDEN",
            "This turn can maintain notes only for its own routine or subscription.",
          );
      };
      const apply = (operations: Parameters<typeof context.store.memories.apply>[2]) =>
        runtimeCall(() =>
          context.store.memories.apply(
            context.organizationId,
            live.userAgentId,
            withSources(operations),
            origin,
            context.now(),
            live.reflection?.entries,
            live.reflection
              ? {
                  turnId: live.turnId,
                  attempt: live.attempt,
                  through: live.reflection.through,
                }
              : undefined,
          ),
        ).pipe(
          Effect.tap(() =>
            Effect.sync(() => context.progressed({ userAgentId: live.userAgentId })),
          ),
          Effect.mapError((failure) => {
            const error = failure instanceof RuntimeWorkError ? failure.cause : failure;
            const review = live.reflection;
            if (review && error instanceof MemoryCapacityError) {
              review.capacity = error;
              const action = review.correctionUsed
                ? "Stop now. The review will pause."
                : "Nothing was saved. Retry the complete batch once, merging duplicates or clearing confirmed resolved notes. Preserve active commitments and rules. If unsafe, stop.";
              return new RuntimeWorkError({
                cause: new ToolError("INVALID_INPUT", `${error.message} ${action}`),
              });
            }
            return new RuntimeWorkError({
              cause: new ToolError(
                "INVALID_INPUT",
                error instanceof Error
                  ? error.message
                  : "Memory could not change. Check the entry IDs, text limits and expiry.",
              ),
            });
          }),
        );
      if (request.tool === "remember") {
        const parsed = mcpTools.remember.input.safeParse(request.input);
        if (!parsed.success) {
          const scope = mcpTools.remember.input.shape.scope.safeParse(request.input.scope);
          const text = z.string().trim().safeParse(request.input.text);
          if (
            scope.success &&
            text.success &&
            parsed.error.issues.some(
              (issue) =>
                issue.code === "too_big" && issue.path.length === 1 && issue.path[0] === "text",
            )
          ) {
            const message = memoryEntryLengthError(scope.data, text.data.length);
            if (message) throw new ToolError("INVALID_INPUT", message);
          }
          throw parsed.error;
        }
        const input = parsed.data;
        check(input.scope);
        if (input.replaces) {
          const replaced = entries.find((entry) => entry.id === input.replaces);
          if (!replaced) throw new ToolError("FORBIDDEN", "This memory is not available here.");
          check(replaced.scope);
        }
        const result = yield* apply([{ op: "add", ...input }]);
        return { id: result.createdIds[0]! };
      }
      if (request.tool === "forget") {
        const input = mcpTools.forget.input.parse(request.input);
        const entry = entries.find((entry) => entry.id === input.id);
        if (!entry) throw new ToolError("FORBIDDEN", "This memory is not available here.");
        check(entry.scope);
        yield* apply([{ op: "remove", ...input }]);
        return { forgotten: true };
      }
      const review = live.reflection;
      if (review) review.attempted = true;
      const input = mcpTools.update_memory.input.parse(request.input);
      if (review?.saving)
        throw new ToolError("INVALID_INPUT", "Wait for the current memory update.");
      if (review?.capacity && !review.committed) {
        if (review.correctionUsed || !input.operations.length)
          throw new ToolError(
            "INVALID_INPUT",
            "Stop now. No update was saved; the review will pause.",
          );
        review.correctionUsed = true;
      }
      if (review) review.saving = true;
      const result = yield* apply(input.operations).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (review) review.saving = false;
          }),
        ),
      );
      if (review) {
        review.committed = true;
        review.applied = result.applied;
      }
      return { applied: result.applied };
    }
    if (keeper) throw new ToolError("FORBIDDEN", "Handoffs are available only in the main folder.");
    const input = mcpTools.save_handoff.input.parse(request.input);
    yield* runtimeCall(() =>
      context.store.handoffs.save(
        context.organizationId,
        live.sessionId,
        live.epoch,
        input,
        context.now(),
      ),
    );
    return { saved: true };
  });

  return async function handle(request: LocalToolRequest): Promise<WorkspaceApiResult> {
    try {
      // SAFETY: tool results are plain JSON objects built above.
      return { success: true, data: (await runRuntime(run(request))) as never };
    } catch (error) {
      if (error instanceof ToolError)
        return { success: false, error: { code: error.code, message: error.message } };
      return {
        success: false,
        error: {
          code: "INVALID_INPUT",
          message:
            "The tool input is not valid. Check the tool schema, entry IDs, scope, text length and expiry, then retry.",
        },
      };
    }
  };
}
