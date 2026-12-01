import type { LocalToolRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import type { LiveTurn, RuntimeContext } from "../runtime/context.ts";
import type { TurnExecutor } from "../runtime/turn-executor.ts";
import { memorySources, resolveMemorySources } from "./memory-sources.ts";

class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function createLocalTools(context: RuntimeContext, deps: { executor: TurnExecutor }) {
  function liveTurn(request: LocalToolRequest): LiveTurn {
    const live = deps.executor.live.get(request.turn.turnId);
    const sameAttempt = live?.attempt === request.turn.attempt && !live.released;
    const sameScope =
      live?.sessionId === request.sessionId &&
      live.userAgentId === request.agentId &&
      request.organizationId === context.organizationId;
    if (!live || !sameAttempt || !sameScope)
      throw new ToolError("FORBIDDEN", "This tool call does not belong to a live turn.");
    return live;
  }

  async function run(request: LocalToolRequest) {
    const live = liveTurn(request);
    const keeper = live.session.kind === "memory";
    const main = live.session.kind !== "helper" && !keeper;
    const origin = {
      turnId: live.turnId,
      conversationId: live.conversationId,
      threadId: live.threadId,
      private: live.session.kind === "dm" || live.reflection?.private === true,
    };
    if (request.tool !== "save_handoff") {
      if ((!main && !keeper) || keeper !== (request.tool === "update_memory"))
        throw new ToolError("FORBIDDEN", "This memory tool is not available in this folder.");
      const entries = await context.store.memories.list(
        context.organizationId,
        live.userAgentId,
        undefined,
        context.now(),
      );
      const sources = live.reflection?.sources ?? memorySources(entries);
      if (!keeper) sources.set(`turn:${live.turnId}`, [{ memoryId: null, ...origin }]);
      const withSources = (operations: Parameters<typeof context.store.memories.apply>[2]) =>
        operations.map((operation) =>
          operation.op === "remove"
            ? operation
            : {
                ...operation,
                provenance: resolveMemorySources(operation.sources, sources, keeper),
              },
        );
      const check = (scope: { kind: string } | undefined) => {
        if (scope?.kind === "profile" && !keeper && live.kind !== "interactive")
          throw new ToolError(
            "FORBIDDEN",
            "Profile memory can change only in an interactive turn or a memory review. Use notes for working state.",
          );
      };
      const apply = async (operations: Parameters<typeof context.store.memories.apply>[2]) => {
        try {
          const result = await context.store.memories.apply(
            context.organizationId,
            live.userAgentId,
            withSources(operations),
            origin,
            context.now(),
          );
          context.progressed({ userAgentId: live.userAgentId });
          return result;
        } catch (error) {
          throw new ToolError(
            "INVALID_INPUT",
            error instanceof Error
              ? error.message
              : "Memory could not change. Check the entry IDs, text limits and expiry.",
          );
        }
      };
      if (request.tool === "remember") {
        const input = mcpTools.remember.input.parse(request.input);
        check(input.scope);
        const result = await apply([{ op: "add", ...input }]);
        return { id: result.createdIds[0]! };
      }
      if (request.tool === "forget") {
        const input = mcpTools.forget.input.parse(request.input);
        check(entries.find((entry) => entry.id === input.id)?.scope);
        await apply([{ op: "remove", id: input.id }]);
        return { forgotten: true };
      }
      const input = mcpTools.update_memory.input.parse(request.input);
      const result = await apply(input.operations);
      if (live.reflection) live.reflection.committed = true;
      return { applied: result.applied };
    }
    if (!main) throw new ToolError("FORBIDDEN", "Handoffs are available only in the main folder.");
    const input = mcpTools.save_handoff.input.parse(request.input);
    await context.store.handoffs.save(
      context.organizationId,
      live.sessionId,
      live.epoch,
      input,
      context.now(),
    );
    return { saved: true };
  }

  return async function handle(request: LocalToolRequest): Promise<WorkspaceApiResult> {
    try {
      // SAFETY: tool results are plain JSON objects built above.
      return { success: true, data: (await run(request)) as never };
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
