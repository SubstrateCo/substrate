import { CancelledError, matchQuery, type Query, type QueryClient } from "@tanstack/react-query";

import { isHarnessKey } from "../keys";
import { markStaleAfterInflight, queryTargetFilter } from "../targets";
import type { RealtimeQueryTarget } from "./domain-policy";
import type { OptimisticHolds } from "./optimistic-holds";
import type { WorkJob } from "./work-queue";

export const everything: RealtimeQueryTarget = { queryKey: [], exceptHarness: true };

export function keepsHarnessRead(query: Query, userId: string) {
  return isHarnessKey(query.queryKey, userId) && query.state.status !== "error";
}

interface RefreshOptions {
  /** The logical time of the change: reads started after it already show the change. */
  since?: number;
  isCurrentRead?: (query: Query) => boolean;
  /**
   * Whether the refresh waits for reads already in flight. Detached, they are still marked
   * stale and read again once they commit, unless the job is cancelled.
   */
  inflightReads?: "await" | "detach";
}

/**
 * Invalidates targets and reads again what a read in flight may have missed. Queries that a
 * pending mutation holds are refreshed after it, without delaying the job.
 */
export function createRefresh({
  queryClient,
  userId,
  fetchStarts,
  holds,
  tick,
}: {
  queryClient: QueryClient;
  userId: string;
  fetchStarts: WeakMap<Query, number>;
  holds: OptimisticHolds;
  /** Advances the logical clock that `fetchStarts` uses and returns the new time. */
  tick: () => number;
}) {
  const targetFilter = (target: RealtimeQueryTarget, predicate: (query: Query) => boolean) => {
    const { exceptHarness, ...rest } = target;
    return queryTargetFilter(
      rest,
      (query) => (!exceptHarness || !keepsHarnessRead(query, userId)) && predicate(query),
    );
  };
  return async function refresh(
    targets: RealtimeQueryTarget[],
    job: WorkJob,
    { since, isCurrentRead, inflightReads = "await" }: RefreshOptions = {},
  ): Promise<void> {
    const holders = holds.holders();
    const fetchedSince = (query: Query) =>
      (since !== undefined && (fetchStarts.get(query) ?? 0) > since) || !!isCurrentRead?.(query);
    const matching = (predicate: (query: Query) => boolean) =>
      new Map(
        targets
          .flatMap((target) =>
            queryClient
              .getQueryCache()
              .findAll(targetFilter(target, (query) => !fetchedSince(query) && predicate(query))),
          )
          .map((query) => [query.queryHash, query]),
      );
    const refetched = (query: Query) =>
      targets.some(
        (target) =>
          target.refetchType !== "none" &&
          matchQuery(
            targetFilter(target, () => true),
            query,
          ),
      );
    const held = matching((query) => holders.has(query.queryHash));
    const inflight = matching(
      (query) => query.state.fetchStatus !== "idle" && !holders.has(query.queryHash),
    );
    const loads = [...inflight.values()].map((query) => ({
      query,
      refetch: refetched(query),
      promise: query.promise,
    }));
    const detach = inflightReads === "detach";
    // Invalidating a query with a read in flight waits for that read.
    const waited = (query: Query) => !detach || !inflight.has(query.queryHash);
    const invalidations = targets.map((target) =>
      queryClient.invalidateQueries(
        targetFilter(
          target,
          (query) => !fetchedSince(query) && waited(query) && !held.has(query.queryHash),
        ),
        { cancelRefetch: false },
      ),
    );
    if (detach)
      void queryClient.invalidateQueries({
        predicate: (query) => !waited(query),
        refetchType: "none",
      });
    const deferred = loads.map(async ({ query, promise, refetch }) => {
      let marked: boolean;
      try {
        marked = await markStaleAfterInflight(
          queryClient,
          query,
          promise,
          () => !job.cancelled() && !fetchedSince(query),
        );
      } catch (error) {
        if (error instanceof CancelledError && !job.cancelled() && query.getObserversCount() === 0)
          return;
        throw error;
      }
      const readAgain = marked && refetch && !query.isDisabled();
      if (!readAgain || job.cancelled()) return;
      await queryClient.query({ ...query.options, queryKey: query.queryKey });
    });
    // Reads that start after the hold already show the change.
    const heldSince = held.size ? (since ?? tick()) : undefined;
    for (const query of held.values()) {
      const target: RealtimeQueryTarget = { queryKey: query.queryKey, exact: true };
      if (!refetched(query)) target.refetchType = "none";
      job.detach(
        holds.released(holders.get(query.queryHash)!).then(() => {
          if (!job.cancelled()) return refresh([target], job, { since: heldSince, inflightReads });
        }),
      );
    }
    if (detach) {
      job.detach(Promise.all(deferred));
      await Promise.all(invalidations);
    } else await Promise.all([...invalidations, ...deferred]);
  };
}
