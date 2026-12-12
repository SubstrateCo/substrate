import { hashKey, type Mutation, type QueryClient, type QueryKey } from "@tanstack/react-query";

/**
 * A mutation that writes query data before its server write commits names those queries in
 * `meta.optimistic`. Realtime refreshes hold them until it settles, pauses or leaves the cache,
 * then refresh them, so a read that predates the commit cannot replace the optimistic value.
 * A write that rereads queries when it settles may name them too: the held refresh skips a
 * query read since, so the write's own change is read once.
 */
interface MutationMeta extends Record<string, unknown> {
  optimistic?: readonly QueryKey[];
  optimisticFor?: (mutation: Mutation) => readonly QueryKey[];
}

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: MutationMeta;
  }
}

function holds(mutation: Mutation) {
  return mutation.state.status === "pending" && !mutation.state.isPaused;
}

export function createOptimisticHolds(queryClient: QueryClient) {
  const mutations = queryClient.getMutationCache();
  const waiting = new Map<() => boolean, () => void>();
  let unsubscribe: (() => void) | undefined;
  function stop() {
    unsubscribe?.();
    unsubscribe = undefined;
  }
  function check() {
    for (const [released, resolve] of waiting)
      if (released()) {
        waiting.delete(released);
        resolve();
      }
    if (!waiting.size) stop();
  }
  return {
    /** The mutations that hold each query, by query hash. */
    holders() {
      const held = new Map<string, Mutation[]>();
      for (const mutation of mutations.getAll()) {
        if (!holds(mutation)) continue;
        const meta = mutation.options.meta;
        const keys = meta?.optimisticFor?.(mutation) ?? meta?.optimistic;
        for (const queryKey of keys ?? []) {
          const hash = hashKey(queryKey);
          held.set(hash, [...(held.get(hash) ?? []), mutation]);
        }
      }
      return held;
    },
    /** Resolves once none of these mutations holds, or when every hold is released. */
    released(holding: Mutation[]) {
      const { promise, resolve } = Promise.withResolvers<void>();
      waiting.set(
        () =>
          holding.every((mutation) => !holds(mutation) || !mutations.getAll().includes(mutation)),
        resolve,
      );
      unsubscribe ??= mutations.subscribe(check);
      check();
      return promise;
    },
    releaseAll() {
      for (const resolve of waiting.values()) resolve();
      waiting.clear();
      stop();
    },
  };
}

export type OptimisticHolds = ReturnType<typeof createOptimisticHolds>;
