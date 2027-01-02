import { CancelledError, notifyManager, type Query, type QueryClient } from "@tanstack/react-query";

import { isHarnessKey, isLinkMetadataKey } from "../../keys";
import {
  compileTargets,
  markStaleAfterInflight,
  queryTargetFilter,
  type TargetAction,
} from "../../targets";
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
    const compiled = compileTargets(targets, targetFilter);
    const activeEntries = compiled.filter((entry) => entry.action !== "stale");
    const refetched = (query: Query) => activeEntries.some((entry) => entry.matches(query));
    const readSince = (query: Query) =>
      (since !== undefined && (fetchStarts.get(query) ?? 0) > since) || !!isCurrentRead?.(query);
    const fetchedSince = (query: Query) =>
      readSince(query) || writtenAlongRead(queryClient, query, refetched);

    // Losing the last observer can revert even the invalidation made during a read.
    // Keep the hint for the next mount, or repair a page that already reopened.
    async function recoverCancellation(query: Query, refetch: boolean) {
      if (job.cancelled() || queryClient.getQueryCache().get(query.queryHash) !== query) return;
      if (query.state.fetchStatus !== "idle" || fetchedSince(query)) return;
      query.invalidate();
      if (refetch && query.isActive() && !query.isStatic())
        await queryClient.query({ ...query.options, queryKey: query.queryKey }).catch(() => {});
    }

    const held = new Map<string, { query: Query; action: TargetAction }>();
    const toRemove = new Set<Query>();
    const toReset = new Set<Query>();
    const toRefetch = new Set<Query>();
    const toStale = new Set<Query>();
    const loads: { query: Query; refetch: boolean; promise: Promise<unknown> | undefined }[] = [];

    for (const query of queryClient.getQueryCache().getAll()) {
      const match = compiled.find((entry) => entry.matches(query));
      if (!match) continue;
      if (fetchedSince(query)) {
        // A newer read need not hold up the batch, but it can still be cancelled.
        if (query.state.fetchStatus !== "idle")
          void query.promise?.catch((error: Error) => {
            if (error instanceof CancelledError && error.revert)
              return recoverCancellation(query, match.action === "refetch");
          });
        continue;
      }
      const hash = query.queryHash;
      if (holders.has(hash)) {
        held.set(hash, { query, action: match.action });
        continue;
      }
      if (match.action === "remove") {
        toRemove.add(query);
        continue;
      }
      if (match.action === "reset") {
        toReset.add(query);
        continue;
      }
      if (query.state.fetchStatus !== "idle") {
        loads.push({ query, refetch: match.action === "refetch", promise: query.promise });
        toStale.add(query);
        continue;
      }
      if (match.action === "refetch") toRefetch.add(query);
      else toStale.add(query);
    }

    if (toRemove.size) queryClient.removeQueries({ predicate: (query) => toRemove.has(query) });
    if (toStale.size)
      notifyManager.batch(() => {
        const cache = queryClient.getQueryCache();
        for (const query of toStale) if (cache.get(query.queryHash) === query) query.invalidate();
      });

    const invalidations: Promise<unknown>[] = [];
    if (toReset.size)
      invalidations.push(queryClient.resetQueries({ predicate: (query) => toReset.has(query) }));
    if (toRefetch.size)
      invalidations.push(
        queryClient.invalidateQueries(
          { refetchType: "active", predicate: (query) => toRefetch.has(query) },
          { cancelRefetch: false },
        ),
      );

    const detach = inflightReads === "detach";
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
        if (error instanceof CancelledError && error.revert)
          return recoverCancellation(query, refetch);
        if (error instanceof CancelledError && !job.cancelled() && query.getObserversCount() === 0)
          return;
        throw error;
      }
      const readAgain = marked && refetch && !query.isDisabled() && !query.isStatic();
      if (!readAgain || job.cancelled()) return;
      await queryClient.query({ ...query.options, queryKey: query.queryKey }).catch(() => {});
    });
    const heldSince = held.size ? (since ?? tick()) : 0;
    for (const { query, action } of held.values()) {
      const target: RealtimeQueryTarget = { queryKey: query.queryKey, exact: true };
      if (action === "remove" || action === "reset") target.mode = action;
      else if (action === "stale") target.refetchType = "none";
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
