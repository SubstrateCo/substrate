import { CancelledError, matchQuery, type Query, type QueryClient } from "@tanstack/react-query";

import { isHarnessKey, isLinkMetadataKey } from "../../keys";
import { markStaleAfterInflight, queryTargetFilter } from "../../targets";
import { writtenAlongRead } from "../access/private-access";
import type { RealtimeQueryTarget } from "../domain-policy";
import type { OptimisticHolds } from "./optimistic-holds";
import { attempt, type WorkJob } from "./work-queue";
import { Effect } from "effect";

export const everything: RealtimeQueryTarget = { queryKey: [], exceptHarness: true };

export function keepsHarnessRead(query: Query, userId: string) {
  return isHarnessKey(query.queryKey, userId) && query.state.status !== "error";
}

export interface RefreshOptions {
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
  const targetFilter = (target: RealtimeQueryTarget) => {
    const { exceptHarness, ...rest } = target;
    // The broad refresh also skips link titles: each read fetches a third-party page.
    const skipped = (query: Query) =>
      keepsHarnessRead(query, userId) || isLinkMetadataKey(query.queryKey);
    return queryTargetFilter(rest, (query) => !exceptHarness || !skipped(query));
  };
  return async function refresh(
    targets: RealtimeQueryTarget[],
    job: WorkJob,
    { since, isCurrentRead, inflightReads = "await" }: RefreshOptions = {},
  ): Promise<void> {
    if (!targets.length) return;
    const holders = holds.holders();
    const filters = targets.map(targetFilter);
    const active = filters.filter((filter) => filter.refetchType !== "none");
    const stale = filters.filter((filter) => filter.refetchType === "none");
    const refetched = (query: Query) => active.some((filter) => matchQuery(filter, query));
    const readSince = (query: Query) =>
      (since !== undefined && (fetchStarts.get(query) ?? 0) > since) || !!isCurrentRead?.(query);
    const fetchedSince = (query: Query) =>
      readSince(query) || writtenAlongRead(queryClient, query, refetched);
    const held = new Map<string, Query>();
    const inflight = new Map<string, Query>();
    const pending = queryClient.getQueryCache().findAll({
      predicate: (query) =>
        (holders.has(query.queryHash) || query.state.fetchStatus !== "idle") &&
        filters.some((filter) => matchQuery(filter, query)) &&
        !fetchedSince(query),
    });
    for (const query of pending) {
      const hash = query.queryHash;
      (holders.has(hash) ? held : inflight).set(hash, query);
    }
    const loads = [...inflight.values()].map((query) => ({
      query,
      refetch: refetched(query),
      promise: query.promise,
    }));
    const detach = inflightReads === "detach";
    // Invalidating a query with a read in flight waits for that read.
    const waited = (query: Query) => !detach || !inflight.has(query.queryHash);
    const invalidate = (group: typeof filters, refetchType: "active" | "none") =>
      group.length
        ? queryClient.invalidateQueries(
            {
              refetchType,
              predicate: (query) =>
                waited(query) &&
                !held.has(query.queryHash) &&
                group.some((filter) => matchQuery(filter, query)) &&
                !fetchedSince(query),
            },
            { cancelRefetch: false },
          )
        : Promise.resolve();
    const invalidations = [invalidate(stale, "none"), invalidate(active, "active")];
    if (detach) for (const query of inflight.values()) query.invalidate();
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
    const heldSince = held.size ? (since ?? tick()) : 0;
    for (const query of held.values()) {
      const target: RealtimeQueryTarget = { queryKey: query.queryKey, exact: true };
      if (!refetched(query)) target.refetchType = "none";
      job.detach(
        Effect.gen(function* () {
          yield* Effect.promise(() => holds.released(holders.get(query.queryHash)!));
          const current = queryClient.getQueryCache().get(query.queryHash);
          if (!current || (fetchStarts.get(current) ?? 0) > heldSince) return;
          yield* attempt(() => refresh([target], job, { since: heldSince, inflightReads }));
        }),
      );
    }
    if (detach) {
      if (deferred.length) job.detach(attempt(() => Promise.all(deferred)));
      await Promise.all(invalidations);
    } else await Promise.all([...invalidations, ...deferred]);
  };
}
