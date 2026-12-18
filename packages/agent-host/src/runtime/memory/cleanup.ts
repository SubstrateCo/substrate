import type { HostReconcileResult } from "@substrate/contracts/agent-work/control";

import type { RuntimeContext } from "../context.ts";
import { runtimeCall } from "../work.ts";
import { Effect } from "effect";

const cleanupIntervalMs = 10 * 60_000;

export function createMemoryCleanup(context: RuntimeContext) {
  let offset = 0;
  let lastCheckedAt: number | null = null;
  let hasMore = false;
  return {
    invalidate() {
      lastCheckedAt = null;
      offset = 0;
      hasMore = false;
    },
    markChecked() {
      if (!hasMore) lastCheckedAt = context.now();
    },
    scopes: Effect.fnUntraced(function* () {
      const now = context.now();
      if (lastCheckedAt !== null && !hasMore && now - lastCheckedAt < cleanupIntervalMs)
        return undefined;
      const agents = yield* runtimeCall(() => context.agents.all());
      const scopes = yield* runtimeCall(() =>
        context.store.memories.scopedRefs(
          context.organizationId,
          agents.filter((agent) => agent.home).map((agent) => agent.id),
          now,
        ),
      );
      if (offset >= scopes.length) offset = 0;
      const batch = scopes.slice(offset, offset + 1000);
      offset += batch.length;
      hasMore = offset < scopes.length;
      return batch.length ? batch : undefined;
    }),
    remove: Effect.fnUntraced(function* (scopes: HostReconcileResult["removedMemoryScopes"] = []) {
      for (const agentId of new Set(scopes.map((scope) => scope.userAgentId))) {
        const agent = yield* runtimeCall(() => context.agents.get(agentId));
        if (!agent?.home) continue;
        const selected = scopes.filter((scope) => scope.userAgentId === agentId);
        const entries = yield* runtimeCall(() =>
          context.store.memories.list(
            context.organizationId,
            agentId,
            selected.map(({ kind, id }) => ({ kind, id })),
            context.now(),
          ),
        );
        if (!entries.length) continue;
        yield* runtimeCall(() =>
          context.store.memories.apply(
            context.organizationId,
            agentId,
            entries.map(({ id }) => ({ op: "remove", id })),
            { turnId: null, conversationId: null, threadId: null },
            context.now(),
          ),
        );
        context.progressed({ userAgentId: agentId });
      }
    }),
  };
}
