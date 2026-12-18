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
  type Mutation,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { messageContextChanged } from "../context/empty-context";
import { createContextPatcher } from "../context/message-patch";
import { isLinkMetadataKey, queryKeys } from "../keys";
import { createBurstPatcher } from "../messaging/burst-patcher";
import {
  canPatchConversationList,
  patchListedConversation,
} from "../messaging/conversations/list-patch";
import { messageChangeKey } from "../messaging/messages/mutations";
import {
  appendNewMessages,
  canAppendNewMessages,
  replyCountUpdate,
  type MessageLocation,
} from "../messaging/messages/new-messages";
import {
  canPatchReactions,
  patchMessageReactions,
  reactionChangeKey,
} from "../messaging/messages/reactions";
import { createReplyCountPatcher } from "../messaging/messages/reply-count-patcher";
import { messageHistoryCache } from "../messaging/options";
import {
  canPatchUnread,
  conversationReadKey,
  patchConversationUnread,
} from "../messaging/unread/read-state";
import { writtenAlongBy } from "../organizations/options";
import { queryTargetFilter } from "../targets";
import { canPatchProject, createProjectPatcher } from "../tasks/realtime-patch";
import { forgetWorkspaceCache } from "../workspace-cache";
import { privateQueries, recheckPrivate, resetPrivate } from "./access/private-access";
import { changePolicy, readsRoute, type Change, type RealtimeQueryTarget } from "./domain-policy";
import { createChangeBatch, type BatchedChanges } from "./refresh/change-batch";
import { createOptimisticHolds } from "./refresh/optimistic-holds";
import { createRefresh, everything, keepsHarnessRead } from "./refresh/refresh";
import { attempt, createWorkQueue, type WorkJob } from "./refresh/work-queue";
import {
  realtimeSyncMachine,
  type RealtimeSyncEvent,
  type RealtimeSyncState,
} from "./sync/sync-machine";
import { isAccessFailure } from "@/api/access-failure";
import { unreadCounts } from "@/api/messaging/read-state";
import { listConversations, listMessages, loadMessageSummary } from "@/api/messaging/requests";
import { getProjectTasks } from "@/api/tasks/requests";
import { Effect } from "effect";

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

/** The project and tasks a task change names: a work hint with tasks, or a task record hint. */
function changedWork(event: Change) {
  const { organizationId } = event;
  if (!organizationId) return undefined;
  if (event.domain === "tasks" && event.projectId && event.taskIds)
    return { organizationId, projectId: event.projectId, taskIds: event.taskIds };
  const taskRecord = event.domain === "records" && event.entityType === "task";
  if (taskRecord && event.entityId && event.location)
    return { organizationId, projectId: event.location, taskIds: [event.entityId] };
  return undefined;
}

function newMessageLocation(event: Change): MessageLocation | undefined {
  const { organizationId, conversationId, messageId, threadId } = event;
  const newMessage = event.domain === "messaging" && event.scope === "messages";
  const named = !!messageId && threadId !== undefined && !!conversationId;
  if (!newMessage || !named || !organizationId) return undefined;
  return { organizationId, conversationId, threadId: threadId ?? undefined };
}

/**
 * The conversation whose unread row a new, edited or deleted message, a read, or the deletion of
 * the conversation can change, and no other.
 */
function unreadConversation(event: Change) {
  const { organizationId, conversationId, messageId } = event;
  if (event.domain !== "messaging" || !organizationId || !conversationId) return undefined;
  if (event.scope === "messages" || event.scope === "edits")
    return messageId ? { organizationId, conversationId } : undefined;
  return event.scope === "read" || event.scope === "removed"
    ? { organizationId, conversationId }
    : undefined;
}

/** The conversation whose membership changed, or which was deleted, when the change names it. */
function membershipChange(event: Change) {
  const { organizationId, conversationId } = event;
  if (event.domain !== "messaging") return undefined;
  if (event.scope !== "members" && event.scope !== "removed") return undefined;
  if (!organizationId || !conversationId) return undefined;
  return { organizationId, conversationId };
}

function reactionMessage(event: Change) {
  const { organizationId, conversationId, messageId } = event;
  if (event.domain !== "messaging" || event.scope !== "reactions") return undefined;
  if (!organizationId || !conversationId || !messageId) return undefined;
  return { organizationId, conversationId, messageId };
}

/**
 * What the echo of a new message this client sent need not read: what `invalidateSentMessage`
 * already read once the send succeeded, after the message committed, and the sender's unread
 * counts and attention, which the sender's own message never changes. A send that joins the
 * conversation hints without a message, so it still refreshes them. Related feeds stay, since the
 * sender's refresh narrows them.
 */
function refreshedBySender(client: QueryClient, event: Change, userId: string): QueryKey[] {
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
    queryKeys.discussionPreview(organizationId, conversationId),
    queryKeys.conversationLinks(organizationId, conversationId),
    queryKeys.messageTargets(organizationId, conversationId),
    ...queryKeys.searches(organizationId),
    queryKeys.messageUnread(organizationId),
    queryKeys.attention(userId),
  ];
}

/** How long after it started an own edit, deletion or settlement still waits for its echo. */
const echoWindowMs = 30_000;

/**
 * Whether a change is the echo of this client's own edit, deletion or settlement, which refreshed
 * what the change touches once it succeeded. Each such mutation takes at most one echo: the first
 * change of its message and kind that arrives within `echoWindowMs` after it started. An echo
 * that arrives before the mutation succeeded refreshes as usual, and so does any later change of
 * the message, such as another person's after an echo that never came. A resync or a new
 * connection expects no more echoes.
 */
function ownMessageChange(client: QueryClient, echoed: WeakSet<Mutation>, event: Change) {
  const { organizationId, conversationId, messageId, scope } = event;
  if (event.domain !== "messaging" || (scope !== "edits" && scope !== "settles")) return false;
  if (!organizationId || !conversationId || !messageId) return false;
  const mutation = client
    .getMutationCache()
    .findAll({ mutationKey: messageChangeKey(organizationId, conversationId, scope, messageId) })
    .find(
      (candidate) =>
        !echoed.has(candidate) &&
        Date.now() - candidate.state.submittedAt < echoWindowMs &&
        (candidate.state.status === "pending" || candidate.state.status === "success"),
    );
  if (!mutation) return false;
  echoed.add(mutation);
  return mutation.state.status === "success";
}

/**
 * Whether a reaction hint is the echo of this client's own toggle, whose response already wrote
 * the message's reactions. The hint names the actor and the emoji, so another person's reaction,
 * or another emoji, never matches. Each toggle takes at most one echo within `echoWindowMs`; an
 * echo that arrives before the toggle succeeded refreshes as usual.
 */
function ownReaction(client: QueryClient, echoed: WeakSet<Mutation>, event: Change) {
  const { organizationId, conversationId, messageId, actorId, emoji } = event;
  if (event.domain !== "messaging" || event.scope !== "reactions") return false;
  if (!organizationId || !conversationId || !messageId) return false;
  // Servers before reaction hints named the actor send neither.
  if (!actorId || !emoji) return false;
  const mutation = client
    .getMutationCache()
    .findAll({ mutationKey: reactionChangeKey(organizationId, conversationId, messageId) })
    .find(
      (candidate) =>
        !echoed.has(candidate) &&
        Date.now() - candidate.state.submittedAt < echoWindowMs &&
        candidate.state.variables === emoji &&
        (candidate.state.status === "pending" ||
          (candidate.state.status === "success" &&
            // SAFETY: a successful `reactionMutationOptions` toggle resolves to its response.
            (candidate.state.data as { actorId?: string } | undefined)?.actorId === actorId)),
    );
  if (!mutation) return false;
  echoed.add(mutation);
  return mutation.state.status === "success";
}

/**
 * Whether a read hint is the echo of this client's first read of a pane that already wrote the
 * conversation's unread row from its response. Each read takes at most one echo, the first read
 * hint of its conversation within `echoWindowMs`; an echo that arrives before the read succeeded
 * reads the row as usual.
 */
function ownRead(client: QueryClient, echoed: WeakSet<Mutation>, event: Change) {
  const { organizationId, conversationId } = event;
  if (event.domain !== "messaging" || event.scope !== "read") return false;
  if (!organizationId || !conversationId) return false;
  const mutation = client
    .getMutationCache()
    .findAll({ mutationKey: conversationReadKey(organizationId), exact: true })
    .find(
      (candidate) =>
        !echoed.has(candidate) &&
        Date.now() - candidate.state.submittedAt < echoWindowMs &&
        // SAFETY: only `conversationReadOptions` uses this key; its variables name the conversation.
        (candidate.state.variables as { conversationId?: string } | undefined)?.conversationId ===
          conversationId &&
        (candidate.state.status === "pending" || candidate.state.status === "success"),
    );
  if (!mutation) return false;
  echoed.add(mutation);
  // SAFETY: a successful `conversationReadOptions` mutation resolves to its read result.
  const result = mutation.state.data as { patched?: boolean } | undefined;
  return mutation.state.status === "success" && result?.patched === true;
}

export function createRealtimeCache({
  queryClient,
  organizationId,
  userId,
  revalidate,
  onHealth,
  batchMs = 50,
  activityWindowMs = 3_000,
  reconcileEveryMs = 5 * 60_000,
  fullSyncEveryMs = 60 * 60_000,
  loadMessages = listMessages,
  loadSummary = loadMessageSummary,
  loadUnread = unreadCounts,
  loadConversations = listConversations,
  loadProjectTasks = getProjectTasks,
  loadContext,
  now = () => performance.now(),
}: {
  queryClient: QueryClient;
  organizationId: string | null;
  userId: string;
  revalidate: (refreshSession?: boolean) => Promise<void>;
  onHealth?: (health: RealtimeHealth) => void;
  batchMs?: number;
  /** A running turn's activity hints refresh at most once per window, then once after it. */
  activityWindowMs?: number;
  reconcileEveryMs?: number;
  /** While the socket stays live, a return reads everything again only this long after a full read. */
  fullSyncEveryMs?: number;
  loadMessages?: typeof listMessages;
  loadSummary?: typeof loadMessageSummary;
  loadUnread?: typeof unreadCounts;
  loadConversations?: typeof listConversations;
  loadProjectTasks?: typeof getProjectTasks;
  loadContext?: Parameters<typeof createContextPatcher>[2];
  /**
   * Milliseconds since the page started, on a monotonic clock. The query cache holds only what
   * this page read, so a read the cache did not see started at 0 or later.
   */
  now?: () => number;
}) {
  const seen = new Set<string>();
  const echoed = new WeakSet<Mutation>();
  /** A full read covers the echoes still expected, which may never arrive. */
  const expectNoEchoes = () => {
    for (const mutation of queryClient.getMutationCache().getAll()) echoed.add(mutation);
  };
  const queue = createWorkQueue();
  const batch = createChangeBatch();
  let cancelFlush: (() => void) | undefined;
  let state: RealtimeSyncState = "idle";
  let syncedAt: number | undefined;
  /** When the last read of everything started: an initial sync, a resync or a reconcile. */
  let fullSyncAt: number | undefined;
  let readyCount = 0;
  let trust = 0;
  const trusted = (epoch: number) => epoch === trust;
  const disposed = () => state === "disposed";
  let clock = 0;
  const fetchStarts = new WeakMap<Query, number>();
  const successfulStarts = new WeakMap<Query, number>();
  const readStarts = new WeakMap<Query, number>();
  const readStart = (query: Query) => readStarts.get(query) ?? 0;
  const isPrivate = privateQueries(organizationId, userId);
  const holds = createOptimisticHolds(queryClient);
  const refresh = createRefresh({ queryClient, userId, fetchStarts, holds, tick: () => ++clock });
  const contextPatcher = createContextPatcher(queryClient, batchMs, loadContext);
  const replyPatcher = createReplyCountPatcher({
    client: queryClient,
    delayMs: batchMs,
    load: loadSummary,
  });
  const unreadPatcher = createBurstPatcher<NonNullable<ReturnType<typeof unreadConversation>>>(
    batchMs,
    (row) => hashKey([row.organizationId, row.conversationId]),
    async (row, shouldApply) => {
      if (
        !canPatchUnread(queryClient, row.organizationId) ||
        holds.holders().has(hashKey(queryKeys.messageUnread(row.organizationId)))
      )
        return false;
      return patchConversationUnread(queryClient, row, { load: loadUnread, shouldApply });
    },
  );
  const projects =
    organizationId === null
      ? undefined
      : createProjectPatcher({
          client: queryClient,
          organizationId,
          delayMs: batchMs,
          readStartedAfter: (query, at) => (successfulStarts.get(query) ?? 0) > at,
          load: loadProjectTasks,
        });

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
    } else if (event.action.type === "success" && !event.action.manual) {
      // Cancellation restores the old success state. Only a completed read covers queued hints.
      successfulStarts.set(event.query, fetchStarts.get(event.query) ?? 0);
    }
    const { query, action } = event;
    const denied = action.type === "error" && isAccessFailure(action.error);
    if (!denied || !isPrivate(query)) return;
    const along = queryClient.getQueryCache().findAll({
      predicate: (other) => {
        const carrier = writtenAlongBy(other.queryKey);
        return !!carrier && hashKey(carrier) === query.queryHash;
      },
    });
    for (const cleared of [query, ...along])
      if (cleared.state.data !== undefined)
        cleared.setState({ ...cleared.state, data: undefined, dataUpdatedAt: 0 });
  });

  function takeBatch() {
    cancelFlush?.();
    cancelFlush = undefined;
    return batch.take();
  }
  function schedule() {
    if (disposed() || cancelFlush || queue.pending("flush")) return;
    cancelFlush = queue.schedule(batchMs, () => {
      cancelFlush = undefined;
      void queue
        .enqueue("flush", flush)
        .catch(() => {})
        .finally(() => {
          if (batch.hasPending) schedule();
        });
    });
  }
  let activity: { targets: RealtimeQueryTarget[]; at?: number } | undefined;
  /**
   * Refreshes the first activity change at once and opens a window. Changes inside it wait for
   * its end and refresh together, so the last change is never dropped.
   */
  function addActivity(targets: RealtimeQueryTarget[], at: number) {
    if (activity) {
      activity.targets.push(...targets);
      activity.at = at;
      return;
    }
    batch.add(targets, at);
    schedule();
    activity = { targets: [] };
    queue.schedule(activityWindowMs, () => {
      const ended = activity;
      activity = undefined;
      if (ended?.at !== undefined && !disposed()) addActivity(ended.targets, ended.at);
    });
  }
  function restore({ targets, route, since }: BatchedChanges) {
    if (since === undefined || disposed()) return;
    batch.add(targets, since, route);
    schedule();
  }
  const flush = Effect.fnUntraced(function* (job: WorkJob) {
    const { targets, route, since } = batch.take();
    const epoch = trust;
    yield* attempt(() => refresh(targets, job, { since }));
    if (route && trusted(epoch)) yield* attempt(() => revalidate(true));
  });

  /** Rechecks private values now and returns the rest of the recheck, to run as queued work. */
  function recheckAccess({ discard = true } = {}) {
    const epoch = ++trust;
    if (discard) void forgetWorkspaceCache(organizationId);
    unreadPatcher.clear();
    replyPatcher.clear();
    contextPatcher.clear();
    // Link titles stay: no access change alters a third-party page, and revocation clears them.
    const reset = recheckPrivate(
      queryClient,
      (query) => isPrivate(query) && !isLinkMetadataKey(query.queryKey),
    );
    return Effect.fnUntraced(function* (job: WorkJob) {
      yield* attempt(() => reset);
      if (!trusted(epoch)) return;
      yield* attempt(() =>
        refresh(
          [
            { queryKey: queryKeys.session },
            { queryKey: queryKeys.organizations },
            { queryKey: queryKeys.userInvitations },
            { queryKey: queryKeys.sharingInvitations },
          ],
          job,
        ),
      );
      if (trusted(epoch)) yield* attempt(() => revalidate(true));
    });
  }
  function accessChange() {
    return queue.enqueue("access", recheckAccess(), ["access"]).catch((error: Error) => {
      transition("failed");
      throw error;
    });
  }

  function revoke() {
    trust++;
    void forgetWorkspaceCache(organizationId);
    unreadPatcher.clear();
    replyPatcher.clear();
    contextPatcher.clear();
    takeBatch();
    activity = undefined;
    holds.releaseAll();
    transition("forbidden");
    return queue.preempt("revoke", () =>
      Effect.gen(function* () {
        yield* attempt(() =>
          resetPrivate(
            queryClient,
            organizationId,
            (query) =>
              isPrivate(query) ||
              partialMatchKey(query.queryKey, queryKeys.user(userId)) ||
              partialMatchKey(query.queryKey, queryKeys.session),
          ),
        );
        yield* attempt(() =>
          Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.organizations }),
            queryClient.invalidateQueries({ queryKey: queryKeys.userInvitations }),
          ]),
        );
        yield* attempt(() => revalidate(true));
      }),
    );
  }

  async function ready(replay: RealtimeReplay | undefined, resumed: boolean) {
    const count = ++readyCount;
    const current = queue.current();
    const resume = resumed && count > 1 && state === "live";
    if (!resume) {
      expectNoEchoes();
      messageContextChanged(queryClient);
    }
    const startedAt = Date.now();
    const readyAt = now();
    transition("ready");
    try {
      if (resume) {
        // Use the live path in order, including access checks and duplicate suppression.
        for (const { ageMs: _ageMs, ...change } of replay?.changes ?? []) {
          if (!current() || disposed()) return;
          await api.receive(change);
        }
      } else if (count === 1) {
        await queue.enqueue("sync", (job) => initialSync(job, readyAt, replay));
      } else await resync();
    } catch (error) {
      if (current() && count === readyCount) transition("syncFailed");
      throw error;
    }
    if (!current() || count !== readyCount) return;
    if (!resume) fullSyncAt = startedAt;
    transition("synced", startedAt);
  }
  function firstChange(id: string) {
    if (seen.has(id)) return false;
    seen.add(id);
    if (seen.size > 1000) seen.delete(seen.values().next().value!);
    return true;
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
    // Only the newest hint in each group can require a wider recheck.
    let accessCutoff = 0;
    let routeCutoff = 0;
    for (const { ageMs, ...event } of changes) {
      if (!firstChange(event.id)) continue;
      const cutoff = readyAt - ageMs;
      if (cutoff <= 0) continue;
      const policy = changePolicy(event);
      const lane = policy.lane(event, userId);
      if (lane.kind === "immediate") {
        marks.push({ cutoff, touches: (query) => matchQuery(lane.filter, query) });
        continue;
      }
      if (event.organizationId !== organizationId) continue;
      const targets = [
        ...policy.targets(event, userId),
        ...(policy.attention(event) ? [{ queryKey: queryKeys.attention(userId) }] : []),
      ];
      const filters = targets.map((target) => queryTargetFilter(target));
      marks.push({
        cutoff,
        touches: (query) => filters.some((filter) => matchQuery(filter, query)),
      });
      if (lane.kind === "access") accessCutoff = Math.max(accessCutoff, cutoff);
      if (readsRoute(policy, event)) routeCutoff = Math.max(routeCutoff, cutoff);
    }
    return {
      marks,
      access: accessCutoff > 0 && readBefore(accessCutoff, isPrivate),
      route: routeCutoff > 0 && readBefore(routeCutoff),
    };
  }
  /**
   * Refreshes what a read sent before ready may have missed. Replay names every change that
   * arrived at the server within `coveredMs` before ready; older servers send none, so every read
   * sent before ready is read again.
   */
  const initialSync = Effect.fnUntraced(function* (
    job: WorkJob,
    readyAt: number,
    replay: RealtimeReplay | undefined,
  ) {
    const covered = readyAt - (replay?.coveredMs ?? 0);
    const missed = replayed(replay?.changes ?? [], readyAt);
    if (missed.access) yield* recheckAccess()(job);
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
    yield* attempt(() => Promise.all([refreshing, sessionRead, loaded(current)]));
    if (current()) yield* attempt(() => revalidate(missed.route));
  });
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
    expectNoEchoes();
    messageContextChanged(queryClient);
    const since = ++clock;
    // A gap alone is not revocation. Reauthorize the saved pages with conditional requests.
    const recheck = recheckAccess({ discard: false });
    const superseded = takeBatch();
    return queue.enqueue(
      "resync",
      (job) =>
        Effect.gen(function* () {
          yield* recheck(job).pipe(Effect.tapError(() => Effect.sync(() => restore(superseded))));
          yield* attempt(() => refresh([everything], job, { since, inflightReads: "detach" }));
        }),
      ["access", "flush"],
    );
  }
  /**
   * Reads everything again unless the cache synced recently. `continuous` means the socket stayed
   * ready the whole time away, with no heartbeat gap (a gap ends the socket), so every hint
   * arrived: then only a full read an hour old or more is repeated, as the repair path for a hint
   * the server never sent.
   */
  function reconcile({ continuous = false }: { continuous?: boolean } = {}) {
    if (disposed()) return Promise.resolve();
    const pending = queue.pending("reconcile");
    if (pending) return pending;
    const startedAt = Date.now();
    if (syncedAt !== undefined && startedAt - syncedAt < reconcileEveryMs) return Promise.resolve();
    const fullyRead = fullSyncAt !== undefined && startedAt - fullSyncAt < fullSyncEveryMs;
    if (continuous && state === "live" && fullyRead) return Promise.resolve();
    return queue.enqueue("reconcile", (job) => reconcileAll(job, startedAt));
  }
  const failedReads = () =>
    queryClient.getQueryCache().findAll({
      predicate: (query) =>
        query.getObserversCount() > 0 &&
        !keepsHarnessRead(query, userId) &&
        query.state.status === "error",
    });
  const reconcileAll = Effect.fnUntraced(
    function* (job: WorkJob, startedAt: number) {
      yield* attempt(() => refresh([everything], job));
      const failed = failedReads();
      if (failed.some((query) => isAccessFailure(query.state.error))) yield* recheckAccess()(job);
      else yield* attempt(() => revalidate());
      if (!failed.length) fullSyncAt = startedAt;
      transition(failed.length ? "failed" : "reconciled", startedAt);
    },
    (work, job) =>
      work.pipe(
        Effect.tapError(() =>
          Effect.gen(function* () {
            if (failedReads().some((query) => isAccessFailure(query.state.error)))
              yield* recheckAccess()(job);
            transition("failed");
          }),
        ),
      ),
  );

  const api = {
    forbidden: revoke,
    resync,
    reconcile,
    async receive(value: RealtimeEvent) {
      const parsed = realtimeEvent.safeParse(value);
      if (disposed() || !parsed.success) return;
      const event = parsed.data;
      if (event.type === "ready") return ready(event.replay, !!event.resumed);
      if (event.type === "presence") return;
      const policy = changePolicy(event);
      const lane = policy.lane(event, userId);
      if (lane.kind === "immediate") {
        await queryClient.invalidateQueries(lane.filter);
        return;
      }
      if (event.organizationId !== organizationId || !firstChange(event.id)) return;
      if (event.domain === "context" || (event.domain === "messaging" && event.scope === "edits"))
        messageContextChanged(queryClient, event.messageId);
      const attention = policy.attention(event) ? [{ queryKey: queryKeys.attention(userId) }] : [];
      if (lane.kind === "access") {
        for (const target of attention) void queryClient.invalidateQueries(target);
        return accessChange();
      }
      const refreshed = [
        ...refreshedBySender(queryClient, event, userId),
        ...(ownRead(queryClient, echoed, event)
          ? [queryKeys.messageUnread(event.organizationId ?? "")]
          : []),
      ];
      const own =
        ownMessageChange(queryClient, echoed, event) || ownReaction(queryClient, echoed, event);
      let targets: RealtimeQueryTarget[] = own
        ? attention
        : [...policy.targets(event, userId), ...attention].filter(
            ({ queryKey }) => !refreshed.some((prefix) => partialMatchKey(queryKey, prefix)),
          );
      const at = ++clock;
      if (event.domain === "agent-work" && event.scope === "activity") {
        addActivity(targets, at);
        return;
      }
      const epoch = trust;
      const contextOrg = event.domain === "context" ? organizationId : null;
      if (contextOrg && event.messageId && event.conversationId) {
        const pages = targets.filter((target) => target.withMessage === event.messageId);
        targets = targets.filter((target) => !pages.includes(target));
        contextPatcher.patch(
          {
            organizationId: contextOrg,
            conversationId: event.conversationId,
            messageId: event.messageId,
          },
          {
            shouldApply: () => trusted(epoch),
            fallback: () => {
              batch.add(pages, at);
              schedule();
            },
          },
        );
      }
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
      const reaction = reactionMessage(event);
      const reactionPages = targets.filter(
        (target) => !!target.withReactionMessage && messageHistoryCache.owns(target.queryKey),
      );
      if (reaction && canPatchReactions(queryClient, reactionPages)) {
        targets = targets.filter((target) => !reactionPages.includes(target));
        void patchMessageReactions(queryClient, reaction, reactionPages, {
          load: loadSummary,
          shouldApply: () => trusted(epoch),
        }).then((applied) => {
          if (applied || !trusted(epoch)) return;
          batch.add(reactionPages, at);
          schedule();
        });
      }
      const unread = unreadConversation(event);
      const unreadKey = unread && hashKey(queryKeys.messageUnread(unread.organizationId));
      const unreadTargets = targets.filter((target) => hashKey(target.queryKey) === unreadKey);
      const patchable =
        !!unread &&
        canPatchUnread(queryClient, unread.organizationId) &&
        !holds.holders().has(unreadKey!);
      if (unread && unreadTargets.length && patchable) {
        targets = targets.filter((target) => !unreadTargets.includes(target));
        unreadPatcher.patch(unread, {
          shouldApply: () => trusted(epoch),
          fallback: () => {
            batch.add(unreadTargets, at);
            schedule();
          },
        });
      }
      const member = membershipChange(event);
      const listKey = member && hashKey(queryKeys.conversationList(member.organizationId));
      const listTargets = targets.filter(
        (target) => target.exact && hashKey(target.queryKey) === listKey,
      );
      if (
        member &&
        listTargets.length &&
        canPatchConversationList(queryClient, member.organizationId)
      ) {
        targets = targets.filter((target) => !listTargets.includes(target));
        void patchListedConversation(queryClient, member, {
          load: loadConversations,
          shouldApply: () => trusted(epoch),
        }).then((applied) => {
          if (applied || !trusted(epoch)) return;
          batch.add(listTargets, at);
          schedule();
        });
      }
      const work = changedWork(event);
      const projectKey = work && hashKey(queryKeys.project(work.organizationId, work.projectId));
      const projectTargets = targets.filter((target) => hashKey(target.queryKey) === projectKey);
      const projectPatchable =
        !!work &&
        projectTargets.length > 0 &&
        canPatchProject(queryClient, work.organizationId, work.projectId);
      if (work && projects && projectPatchable) {
        targets = targets.filter((target) => !projectTargets.includes(target));
        void projects.patch(work.projectId, work.taskIds, at).then((applied) => {
          if (applied || !trusted(epoch)) return;
          batch.add(projectTargets, at);
          schedule();
        });
      }
      const replyUpdate = location?.threadId && replyCountUpdate(queryClient, location);
      if (replyUpdate === "none") narrow(undefined);
      if (location && replyUpdate === "root") {
        const root = hashKey(queryKeys.messages(location.organizationId, location.conversationId));
        const taken = targets.filter((target) => hashKey(target.queryKey) === root);
        targets = targets.filter((target) => !taken.includes(target));
        replyPatcher.patch(location, {
          shouldApply: () => trusted(epoch),
          fallback: () => {
            batch.add(taken, at);
            schedule();
          },
        });
      }
      batch.add(targets, at, readsRoute(policy, event));
      schedule();
    },
    dispose() {
      transition("dispose");
      trust++;
      unreadPatcher.clear();
      replyPatcher.clear();
      contextPatcher.clear();
      queue.clear();
      holds.releaseAll();
      takeBatch();
      activity = undefined;
      projects?.dispose();
      unsubscribeCache();
      void queryClient.cancelQueries({ predicate: isPrivate });
      void queryClient.cancelQueries({ queryKey: queryKeys.session });
      void queryClient.cancelQueries({ queryKey: queryKeys.agents(userId) });
    },
  };
  return api;
}
