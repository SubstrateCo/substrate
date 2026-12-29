import type { HostReconcileResult } from "@substrate/contracts/agent-work/control";

import type { RuntimeContext } from "../context.ts";
import { runtimeCall } from "../work.ts";
import { Effect, MutableHashSet } from "effect";

const cleanupIntervalMs = 10 * 60_000;

type ScopedMemoryRef = NonNullable<HostReconcileResult["removedMemoryScopes"]>[number];

export function createMemoryCleanup(context: RuntimeContext) {
  let checked = MutableHashSet.empty<ScopedMemoryRef>();
  let lastCheckedAt: number | null = null;
  return {
    invalidate() {
      lastCheckedAt = null;
      checked = MutableHashSet.empty();
    },
    scopes: Effect.fnUntraced(function* () {
      const now = context.now();
      if (lastCheckedAt !== null && now - lastCheckedAt < cleanupIntervalMs) return undefined;
      const pass = checked;
      const agents = yield* runtimeCall(() => context.agents.all());
      const scopes = yield* runtimeCall(() =>
        context.store.memories.scopedRefs(
          context.organizationId,
          agents.filter((agent) => agent.home).map((agent) => agent.id),
          now,
        ),
      );
      const pending = MutableHashSet.size(pass)
        ? scopes.filter((scope) => !MutableHashSet.has(pass, scope))
        : scopes;
      const batch = pending.slice(0, 1000);
      return {
        batch,
        markChecked() {
          if (pass !== checked) return;
          if (batch.length < pending.length) {
            for (const scope of batch) MutableHashSet.add(pass, scope);
          } else {
            MutableHashSet.clear(checked);
            lastCheckedAt = context.now();
          }
        },
      };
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
