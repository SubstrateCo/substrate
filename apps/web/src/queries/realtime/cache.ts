import {
  realtimeEvent,
  type RealtimeEvent,
  type RealtimeReplay,
} from "@substrate/contracts/realtime";

import {
  CancelledError,
  hashKey,
  matchQuery,
  partialMatchKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { queryKeys } from "../keys";
import {
  appendNewMessages,
  canAppendNewMessages,
  refreshReplyCount,
  replyCountUpdate,
  type MessageLocation,
} from "../messaging/messages/new-messages";
import { queryTargetFilter } from "../targets";
import { privateQueries, recheckPrivate, resetPrivate } from "./access/private-access";
import { changePolicy, type Change, type RealtimeQueryTarget } from "./domain-policy";
import { createChangeBatch, type BatchedChanges } from "./refresh/change-batch";
import { createOptimisticHolds } from "./refresh/optimistic-holds";
import { createRefresh, everything, keepsHarnessRead } from "./refresh/refresh";
import { createWorkQueue, type WorkJob } from "./refresh/work-queue";
import {
  realtimeSyncMachine,
  type RealtimeSyncEvent,
  type RealtimeSyncState,
} from "./sync/sync-machine";
import { isAccessFailure } from "@/api/access-failure";
import { loadMessageTarget } from "@/api/context/message-targets";
import { listMessages } from "@/api/messaging/requests";

export type RealtimeHealth = "syncing" | "fresh" | "stale";

const syncHealth = {
  idle: "fresh",
  syncing: "syncing",
  live: "fresh",
  degraded: "stale",
  revoked: "stale",
} satisfies Record<Exclude<RealtimeSyncState, "disposed">, RealtimeHealth>;

function health(state: RealtimeSyncState): RealtimeHealth | undefined {
  return state === "disposed" ? undefined : syncHealth[state];
}

export function realtimeQueryTargets(event: Change, userId: string): RealtimeQueryTarget[] {
  return changePolicy(event).targets(event, userId);
}

function newMessageLocation(event: Change): MessageLocation | undefined {
  const { organizationId, conversationId, messageId, threadId } = event;
  const newMessage = event.domain === "messaging" && event.scope === "messages";
  const named = !!messageId && threadId !== undefined && !!conversationId;
  if (!newMessage || !named || !organizationId) return undefined;
  return { organizationId, conversationId, threadId: threadId ?? undefined };
}

/**
 * What a sender's own refresh already read for a new message it sent: `invalidateSentMessage`
 * starts once the send succeeds, after the message commits. Unread counts, related feeds and
 * attention stay, since the sender's refresh skips or narrows them.
 */
function refreshedBySender(client: QueryClient, event: Change): QueryKey[] {
  const { organizationId, conversationId, messageId } = event;
  const created = event.domain === "messaging" && event.scope === "messages" && !!messageId;
  if (!created || !organizationId || !conversationId) return [];
  const sent = client
    .getMutationCache()
    .findAll({ mutationKey: queryKeys.messages(organizationId, conversationId), status: "success" })
    .some((mutation) => {
      if (mutation.options.mutationKey?.at(-1) !== "send") return false;
      // SAFETY: only `sendMessageMutationOptions` uses a "send" key under a history key, and its
      // mutation resolves to the sent message.
      const message = mutation.state.data as { id: string } | undefined;
      return message?.id === messageId;
    });
  if (!sent) return [];
  return [
    queryKeys.conversationLinks(organizationId, conversationId),
    queryKeys.messageTargets(organizationId, conversationId),
    ...queryKeys.searches(organizationId),
  ];
}

export function createRealtimeCache({
  queryClient,
  organizationId,
  userId,
  revalidate,
  onHealth,
  batchMs = 50,
  reconcileEveryMs = 5 * 60_000,
  loadMessages = listMessages,
  loadTarget = loadMessageTarget,
  now = () => performance.now(),
}: {
  queryClient: QueryClient;
  organizationId: string | null;
  userId: string;
  revalidate: (refreshSession?: boolean) => Promise<void>;
  onHealth?: (health: RealtimeHealth) => void;
  batchMs?: number;
  reconcileEveryMs?: number;
  loadMessages?: typeof listMessages;
  loadTarget?: typeof loadMessageTarget;
  /**
   * Milliseconds since the page started, on a monotonic clock. The query cache holds only what
   * this page read, so a read the cache did not see started at 0 or later.
   */
  now?: () => number;
}) {
  const seen = new Set<string>();
  const queue = createWorkQueue();
  const batch = createChangeBatch();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let state: RealtimeSyncState = "idle";
  let syncedAt: number | undefined;
  let readyCount = 0;
  // Private values loaded under an older trust epoch must not be written back.
  let trust = 0;
  const trusted = (epoch: number) => epoch === trust;
  const disposed = () => state === "disposed";
  let clock = 0;
  const fetchStarts = new WeakMap<Query, number>();
  const readStarts = new WeakMap<Query, number>();
  const readStart = (query: Query) => readStarts.get(query) ?? 0;
  const isPrivate = privateQueries(organizationId, userId);
  const holds = createOptimisticHolds(queryClient);
  const refresh = createRefresh({ queryClient, userId, fetchStarts, holds, tick: () => ++clock });

  function transition(event: RealtimeSyncEvent, at?: number) {
    const next = realtimeSyncMachine.next(state, event);
    if (!next) return;
    const before = health(state);
    state = next;
    if (next === "live") syncedAt = at;
    if (next === "degraded" || next === "revoked") syncedAt = undefined;
    const after = health(next);
    if (after && after !== before) onHealth?.(after);
  }

  const unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    if (event.action.type === "fetch") {
      fetchStarts.set(event.query, ++clock);
      readStarts.set(event.query, now());
    }
    const { query, action } = event;
    const denied = action.type === "error" && isAccessFailure(action.error);
    if (denied && query.state.data !== undefined && isPrivate(query))
      query.setState({ ...query.state, data: undefined, dataUpdatedAt: 0 });
  });

  function takeBatch() {
    clearTimeout(timer);
    timer = undefined;
    return batch.take();
  }
  function schedule() {
    if (disposed() || timer !== undefined || queue.pending("flush")) return;
    timer = setTimeout(() => {
      timer = undefined;
      void queue
        .enqueue("flush", flush)
        .catch(() => {})
        .finally(() => {
          if (batch.size) schedule();
        });
    }, batchMs);
  }
  function restore({ targets, route, since }: BatchedChanges) {
    if (since === undefined || disposed()) return;
    batch.add(targets, since, route);
    schedule();
  }
  async function flush(job: WorkJob) {
    const { targets, route, since } = batch.take();
    const epoch = trust;
    await refresh(targets, job, { since });
    // A recheck since then revalidates the route itself.
    if (route && trusted(epoch) && !job.cancelled()) await revalidate(true);
  }

  /** Rechecks private values now and returns the rest of the recheck, to run as queued work. */
  function recheckAccess() {
    const epoch = ++trust;
    const reset = recheckPrivate(queryClient, isPrivate);
    return async (job: WorkJob) => {
      await reset;
      if (!trusted(epoch)) return;
      await refresh(
        [
          { queryKey: queryKeys.session },
          { queryKey: queryKeys.organizations },
          { queryKey: queryKeys.userInvitations },
          { queryKey: queryKeys.sharingInvitations },
        ],
        job,
      );
      if (trusted(epoch)) await revalidate(true);
    };
  }
  function accessChange() {
    return queue.enqueue("access", recheckAccess(), ["access"]).catch((error: Error) => {
      transition("failed");
      throw error;
    });
  }

  function revoke() {
    trust++;
    takeBatch();
    // Held refreshes belong to the work that revocation cancels.
    holds.releaseAll();
    transition("forbidden");
    return queue.preempt("revoke", async (job) => {
      const stopped = () => job.cancelled() || disposed();
      await resetPrivate(
        queryClient,
        organizationId,
        (query) =>
          isPrivate(query) ||
          partialMatchKey(query.queryKey, queryKeys.user(userId)) ||
          partialMatchKey(query.queryKey, queryKeys.session),
      );
      if (stopped()) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.organizations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.userInvitations }),
      ]);
      if (!stopped()) await revalidate(true);
    });
  }

  function ready(replay: RealtimeReplay | undefined) {
    const count = ++readyCount;
    const startedAt = Date.now();
    const readyAt = now();
    transition("ready");
    const work =
      count === 1 ? queue.enqueue("sync", (job) => initialSync(job, readyAt, replay)) : resync();
    return work.then(
      () => {
        if (count === readyCount) transition("synced", startedAt);
      },
      (error: Error) => {
        if (count === readyCount) transition("syncFailed");
        throw error;
      },
    );
  }
  /** Whether a read of the page that the predicate selects started before `cutoff`. */
  function readBefore(cutoff: number, selects: (query: Query) => boolean = () => true) {
    return queryClient
      .getQueryCache()
      .getAll()
      .some(
        (query) => readStart(query) < cutoff && !keepsHarnessRead(query, userId) && selects(query),
      );
  }
  /**
   * What the replayed changes require: a read that started before a change arrived at the server
   * may not show it. Each mark names the reads a change touches and when they must have started.
   */
  function replayed(changes: RealtimeReplay["changes"], readyAt: number) {
    const marks: { cutoff: number; touches: (query: Query) => boolean }[] = [];
    let access = false;
    let route = false;
    for (const { ageMs, ...event } of changes) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      if (seen.size > 1000) seen.delete(seen.values().next().value!);
      const cutoff = readyAt - ageMs;
      const policy = changePolicy(event);
      const lane = policy.lane(event);
      if (lane.kind === "immediate") {
        marks.push({ cutoff, touches: (query) => matchQuery(lane.filter, query) });
        continue;
      }
      if (event.organizationId !== organizationId) continue;
      const targets = [
        ...policy.targets(event, userId),
        ...(policy.attention(event) ? [{ queryKey: queryKeys.attention(userId) }] : []),
      ];
      marks.push({
        cutoff,
        touches: (query) => targets.some((target) => matchQuery(queryTargetFilter(target), query)),
      });
      access ||= lane.kind === "access" && readBefore(cutoff, isPrivate);
      route ||= policy.route && readBefore(cutoff);
    }
    return { marks, access, route };
  }
  /**
   * Refreshes what a read sent before ready may have missed. Replay names every change that
   * arrived at the server within `coveredMs` before ready; older servers send none, so every read
   * sent before ready is read again.
   */
  async function initialSync(job: WorkJob, readyAt: number, replay: RealtimeReplay | undefined) {
    const covered = readyAt - (replay?.coveredMs ?? 0);
    const missed = replayed(replay?.changes ?? [], readyAt);
    if (missed.access) await recheckAccess()(job);
    const epoch = trust;
    const current = () => trusted(epoch) && !job.cancelled();
    const refreshing = refresh([everything], job, {
      isCurrentRead: (query) => {
        const start = readStart(query);
        return (
          start >= covered &&
          missed.marks.every(({ cutoff, touches }) => start >= cutoff || !touches(query))
        );
      },
    });
    const session = queryClient.getQueryCache().find({ queryKey: queryKeys.session, exact: true });
    const sessionRead = session
      ? queryClient.query({ ...session.options, queryKey: session.queryKey, staleTime: Infinity })
      : Promise.resolve();
    await Promise.all([refreshing, sessionRead, loaded(current)]);
    if (current()) await revalidate(missed.route);
  }
  async function loaded(current: () => boolean) {
    for (let round = 0; round < 5 && current(); round++) {
      const reading = queryClient.getQueryCache().findAll({
        predicate: (query) =>
          query.state.fetchStatus === "fetching" &&
          query.getObserversCount() > 0 &&
          !keepsHarnessRead(query, userId),
      });
      if (!reading.length) return;
      await Promise.all(
        reading.map((query) =>
          Promise.resolve(query.promise).catch((error: Error) => {
            if (!(error instanceof CancelledError)) throw error;
          }),
        ),
      );
    }
  }
  function resync() {
    if (disposed()) return Promise.resolve();
    const pending = queue.pending("resync");
    if (pending) return pending;
    const since = ++clock;
    const recheck = recheckAccess();
    // Reading everything again covers the batched changes and any queued recheck.
    const superseded = takeBatch();
    return queue.enqueue(
      "resync",
      async (job) => {
        try {
          await recheck(job);
        } catch (error) {
          restore(superseded);
          throw error;
        }
        // Reads started before a reconnect may never settle; they are repeated once they do.
        if (!job.cancelled()) await refresh([everything], job, { since, inflightReads: "detach" });
      },
      ["access", "flush"],
    );
  }
  function reconcile() {
    if (disposed()) return Promise.resolve();
    const pending = queue.pending("reconcile");
    if (pending) return pending;
    const startedAt = Date.now();
    if (syncedAt !== undefined && startedAt - syncedAt < reconcileEveryMs) return Promise.resolve();
    return queue.enqueue("reconcile", (job) => reconcileAll(job, startedAt));
  }
  const failedReads = () =>
    queryClient.getQueryCache().findAll({
      predicate: (query) =>
        query.getObserversCount() > 0 &&
        !keepsHarnessRead(query, userId) &&
        query.state.status === "error",
    });
  async function reconcileAll(job: WorkJob, startedAt: number) {
    try {
      await refresh([everything], job);
      if (job.cancelled()) return;
      const failed = failedReads();
      if (failed.some((query) => isAccessFailure(query.state.error))) await recheckAccess()(job);
      else await revalidate();
      if (!job.cancelled()) transition(failed.length ? "failed" : "reconciled", startedAt);
    } catch (error) {
      if (!job.cancelled()) {
        if (failedReads().some((query) => isAccessFailure(query.state.error)))
          await recheckAccess()(job);
        if (!job.cancelled()) transition("failed");
      }
      throw error;
    }
  }

  return {
    forbidden: revoke,
    resync,
    reconcile,
    async receive(value: RealtimeEvent) {
      const parsed = realtimeEvent.safeParse(value);
      if (disposed() || !parsed.success) return;
      const event = parsed.data;
      if (event.type === "ready") return ready(event.replay);
      if (event.type === "presence") return;
      const policy = changePolicy(event);
      const lane = policy.lane(event);
      if (lane.kind === "immediate") {
        await queryClient.invalidateQueries(lane.filter);
        return;
      }
      if (event.organizationId !== organizationId || seen.has(event.id)) return;
      seen.add(event.id);
      if (seen.size > 1000) seen.delete(seen.values().next().value!);
      const attention = policy.attention(event) ? [{ queryKey: queryKeys.attention(userId) }] : [];
      if (lane.kind === "access") {
        for (const target of attention) void queryClient.invalidateQueries(target);
        return accessChange();
      }
      const refreshed = refreshedBySender(queryClient, event);
      let targets = [...policy.targets(event, userId), ...attention].filter(
        ({ queryKey }) => !refreshed.some((prefix) => partialMatchKey(queryKey, prefix)),
      );
      const at = ++clock;
      const epoch = trust;
      const location = newMessageLocation(event);
      const narrow = (
        threadId: string | undefined,
        read?: (shouldApply: () => boolean) => Promise<boolean>,
      ) => {
        const { organizationId: org, conversationId } = location!;
        const history = hashKey(queryKeys.messages(org, conversationId, threadId));
        const taken = targets.filter((target) => hashKey(target.queryKey) === history);
        targets = targets.filter((target) => !taken.includes(target));
        void read?.(() => trusted(epoch)).then((current) => {
          if (current || !trusted(epoch)) return;
          batch.add(taken, at);
          schedule();
        });
      };
      if (location && canAppendNewMessages(queryClient, location))
        narrow(location.threadId, (shouldApply) =>
          appendNewMessages(queryClient, location, {
            messageId: event.messageId,
            load: loadMessages,
            shouldApply,
          }),
        );
      const replyUpdate = location?.threadId && replyCountUpdate(queryClient, location);
      if (replyUpdate === "none") narrow(undefined);
      if (replyUpdate === "root")
        narrow(undefined, (shouldApply) =>
          refreshReplyCount(queryClient, location!, { load: loadTarget, shouldApply }),
        );
      batch.add(targets, at, policy.route);
      schedule();
    },
    dispose() {
      transition("dispose");
      trust++;
      queue.clear();
      holds.releaseAll();
      takeBatch();
      unsubscribeCache();
      void queryClient.cancelQueries({ predicate: isPrivate });
      void queryClient.cancelQueries({ queryKey: queryKeys.session });
      void queryClient.cancelQueries({ queryKey: queryKeys.agents(userId) });
    },
  };
}
