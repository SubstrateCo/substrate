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
  errorMessage?: string;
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
  const waiting = new Map<() => void, Mutation[]>();
  let unsubscribe: (() => void) | undefined;
  let present: Set<Mutation> | undefined;
  function stillHeld(mutation: Mutation) {
    if (!holds(mutation)) return false;
    present ??= new Set(mutations.getAll());
    return present.has(mutation);
  }
  function stop() {
    unsubscribe?.();
    unsubscribe = undefined;
    present = undefined;
  }
  function check() {
    present = undefined;
    for (const [resolve, holding] of waiting)
      if (!holding.some(stillHeld)) {
        waiting.delete(resolve);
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
          const group = held.get(hash);
          if (group) group.push(mutation);
          else held.set(hash, [mutation]);
        }
      }
      return held;
    },
    /** Resolves once none of these mutations holds, or when every hold is released. */
    released(holding: Mutation[]) {
      unsubscribe ??= mutations.subscribe(check);
      if (!holding.some(stillHeld)) {
        if (!waiting.size) stop();
        return Promise.resolve();
      }
      const { promise, resolve } = Promise.withResolvers<void>();
      waiting.set(resolve, holding);
      return promise;
    },
    releaseAll() {
      for (const resolve of waiting.keys()) resolve();
      waiting.clear();
      stop();
    },
  };
}

export type OptimisticHolds = ReturnType<typeof createOptimisticHolds>;
