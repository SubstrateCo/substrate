import {
  mutationOptions,
  queryOptions,
  replaceEqualDeep,
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { useEffect, useMemo, useRef, useState } from "react";

import { createReadQueue } from "./read-queue";
import { api, get, jsonRequest } from "@/api/client";
import { queryKeys } from "@/queries/keys";
import { startRowPatch } from "@/queries/messaging/row-patch";
import { unreadRepliesByThread } from "@/queries/messaging/unread/unread-replies";
import {
  currentViewerId,
  reconcileLocalChanges,
  type LocalChange,
} from "@/queries/realtime/domain-policy";
import { realtimeHealth } from "@/queries/realtime/health";
import { realtimeViewing } from "@/queries/realtime/viewing";
import { Clock, Effect, Exit, Fiber, Schedule, Scope } from "effect";

export const unreadCounts = get(api.messaging.unread.$get);
const markConversationRead = jsonRequest(api.messaging.read.$post);

export const unreadCountsOptions = (organizationId: string | null | undefined) =>
  queryOptions({
    queryKey: queryKeys.messageUnread(organizationId ?? ""),
    queryFn: organizationId
      ? ({ signal }) => unreadCounts({ data: { organizationId }, signal })
      : skipToken,
    retry: false,
  });

export type UnreadRows = Awaited<ReturnType<typeof unreadCounts>>;

function settledUnreadQuery(client: QueryClient, organizationId: string) {
  const { queryHash } = client.defaultQueryOptions(unreadCountsOptions(organizationId));
  const query = client.getQueryCache().get<UnreadRows>(queryHash);
  if (
    query?.state.status === "success" &&
    query.state.fetchStatus === "idle" &&
    !query.state.isInvalidated
  )
    return query;
}

/** Whether the loaded unread list is settled, so one conversation's row can be patched into it. */
export function canPatchUnread(client: QueryClient, organizationId: string) {
  return !!settledUnreadQuery(client, organizationId);
}

/**
 * Patches one unread row. Returns false when a full-list refresh is needed; a newer patch
 * counts as handled.
 */
export async function patchConversationUnread(
  client: QueryClient,
  conversation: { organizationId: string; conversationId: string },
  { load, shouldApply = () => true }: { load: typeof unreadCounts; shouldApply?: () => boolean },
): Promise<boolean> {
  const query = settledUnreadQuery(client, conversation.organizationId);
  if (!query) return false;
  const patch = startRowPatch(client, query, conversation.conversationId);
  let rows: UnreadRows;
  try {
    rows = await load({ data: conversation });
  } catch {
    patch.stop();
    return false;
  }
  return patch.commit(shouldApply, () => {
    const next = rows.find(
      (row) => row.conversationId === conversation.conversationId && row.unreadCount,
    );
    client.setQueryData<UnreadRows>(query.queryKey, (current) => {
      if (!current) return current;
      const index = current.findIndex((row) => row.conversationId === conversation.conversationId);
      if (index < 0) return next ? [...current, next] : undefined;
      if (next && replaceEqualDeep(current[index], next) === current[index]) return undefined;
      return next ? current.with(index, next) : current.toSpliced(index, 1);
    });
  });
}

export function useOpeningUnread(
  organizationId: string,
  conversationId: string,
  openThreadId?: string,
) {
  const unread = useQuery({
    ...unreadCountsOptions(organizationId),
    select: (rows) => rows.find((item) => item.conversationId === conversationId),
  });
  const [opening, setOpening] = useState<{
    conversationId: string;
    messageId: string | null;
    replyThreadIds: string[];
    openedThreadIds: string[];
  }>();
  const row = unread.data;
  let current = opening;
  if (current?.conversationId !== conversationId) {
    if (unread.isPending)
      return { ready: false, messageId: null, unreadReplies: new Map<string, number>() };
    current = {
      conversationId,
      messageId: row?.firstUnreadMessageId ?? null,
      replyThreadIds: row?.unreadReplyThreadIds ?? [],
      openedThreadIds: openThreadId ? [openThreadId] : [],
    };
    setOpening(current);
  } else if (openThreadId && !current.openedThreadIds.includes(openThreadId))
    setOpening({ ...current, openedThreadIds: [...current.openedThreadIds, openThreadId] });
  return {
    ready: true,
    messageId: current.messageId,
    unreadReplies: unreadRepliesByThread({
      opening: current.replyThreadIds,
      live: row?.unreadReplyThreadIds ?? [],
      opened: current.openedThreadIds,
      openThreadId,
    }),
  };
}

function readChanges(
  { moved, cleared }: { moved: boolean; cleared: boolean },
  conversationId?: string,
): LocalChange[] {
  const scope = conversationId
    ? { scope: "read" as const, conversationId }
    : { scope: "read" as const };
  return [
    ...(moved ? [{ domain: "messaging" as const, ...scope }] : []),
    ...(cleared ? [{ domain: "notifications" as const, ...scope }] : []),
  ];
}

function reconcileReadChanges(
  client: QueryClient,
  organizationId: string,
  changes: LocalChange[],
  options: { userId?: string; live?: boolean },
) {
  if (!changes.length) return Promise.resolve();
  if (
    options.live === undefined &&
    realtimeHealth.deferReadFallback(organizationId, () => {
      void reconcileLocalChanges(client, organizationId, changes, {
        ...options,
        live: false,
      }).catch(() => {});
    })
  )
    // A committed read must not hold up the pane's queued lease holds or releases.
    return Promise.resolve();
  return reconcileLocalChanges(client, organizationId, changes, options);
}

/** A read moved the unread marker or cleared notifications. */
export function invalidateReadState(
  client: QueryClient,
  organizationId: string,
  { moved, cleared }: { moved: boolean; cleared: boolean },
) {
  const changes = readChanges({ moved, cleared });
  if (!changes.length) return Promise.resolve();
  // Sidebar failures also reconcile their optimistic changes while live.
  const userId =
    cleared && !realtimeHealth.isLive(organizationId) ? currentViewerId(client) : undefined;
  return reconcileLocalChanges(client, organizationId, changes, { live: false, userId });
}

type ReadInput = Omit<Parameters<typeof markConversationRead>[0]["data"], "organizationId">;

/**
 * Marks a conversation or thread read. While realtime is live, the server's realtime hints
 * reconcile unread counts and notifications; otherwise this reconciles the affected queries once
 * the write commits, giving the initial connected sync up to 250 ms to take over.
 */
export function conversationReadOptions(
  client: QueryClient,
  organizationId: string,
  live?: boolean,
  read = markConversationRead,
) {
  return mutationOptions({
    networkMode: "always",
    onMutate: () => currentViewerId(client),
    mutationFn: (data: ReadInput) => read({ data: { ...data, organizationId } }),
    onSuccess: (result, data, userId) => {
      void reconcileReadChanges(client, organizationId, readChanges(result, data.conversationId), {
        userId,
        live,
      }).catch(() => {});
    },
  });
}

const leaseRenewal = 30_000;
const foreground = () => document.visibilityState === "visible" && document.hasFocus();

function listenForeground(sync: () => void) {
  window.addEventListener("focus", sync);
  window.addEventListener("blur", sync);
  document.addEventListener("visibilitychange", sync);
  return () => {
    window.removeEventListener("focus", sync);
    window.removeEventListener("blur", sync);
    document.removeEventListener("visibilitychange", sync);
  };
}

/**
 * Reads the newest message of one timeline or thread while the pane is in the foreground, and
 * holds a viewing lease on it for the lifetime of the pane. The server reads each message that
 * arrives under a fresh lease for the viewer, so a new message read under the lease sends nothing.
 * While realtime is live, the connection holds the lease: the server keeps it alive while it hears
 * from the socket and ends it when the pane lets go or the socket closes, so the pane sends no
 * renewal. Otherwise the pane renews it every 30 s, and the next renewal carries a skipped read.
 * The lease is per person, so another device can end it; when the unread row then shows this
 * pane's timeline or thread unread, the skipped read is sent at once.
 */
export function viewConversation(
  /** `renewal` repeats a read of this message, only to renew its lease. */
  send: (messageId: string, viewing: boolean, renewal?: boolean) => Promise<void>,
  {
    initialMessageId,
    isForeground = foreground,
    listen = listenForeground,
    watchUnread,
    isUnread = () => false,
    clock = Effect.runSync(Clock.Clock),
    connection = {
      isLive: () => false,
      isOpen: () => true,
      watchLive: () => () => {},
      hold: () => {},
    },
  }: {
    initialMessageId?: string;
    isForeground?: () => boolean;
    listen?: (sync: () => void) => () => void;
    /** Calls `unread` when the unread row shows this pane's timeline or thread unread. */
    watchUnread: (unread: () => void) => () => void;
    /** Whether the unread row currently shows this pane's timeline or thread unread. */
    isUnread?: () => boolean;
    clock?: Clock.Clock;
    /** The realtime connection, which holds the lease while it is live. */
    connection?: {
      isLive: () => boolean;
      /** False once the workspace closed or its session was refused: nothing more is sent. */
      isOpen: () => boolean;
      /** Calls `changed` when the connection becomes live or stops being live. */
      watchLive: (changed: () => void) => () => void;
      /** Tells the connection that this pane holds, or no longer holds, its lease. */
      hold: (held: boolean) => void;
    };
  },
) {
  const scope = Scope.makeUnsafe();
  const fork = Effect.forkIn(scope, { startImmediately: true });
  let currentMessageId = initialMessageId;
  let holding = false;
  let leaseAt: number | undefined;
  let leaseVersion = 0;
  let read = false;
  let skipped = false;

  const isFreshLease = () =>
    holding &&
    leaseAt !== undefined &&
    (connection.isLive() || clock.currentTimeMillisUnsafe() - leaseAt < leaseRenewal);

  // The socket can maintain a confirmed lease, but cannot establish one on its own.
  const lease = (first = false, renewal = false) => {
    if (!currentMessageId || !connection.isOpen()) return;
    const messageId = currentMessageId;
    if (first) {
      skipped = false;
      read = true;
      leaseAt = undefined;
      leaseVersion++;
    }
    const version = leaseVersion;
    const request = Effect.tryPromise({
      try: () => send(messageId, true, renewal),
      catch: (cause) => ({ _tag: "ConversationReadFailed" as const, cause, renewal }),
    }).pipe(
      Effect.match({
        onSuccess: () => {
          if (holding && version === leaseVersion) leaseAt = clock.currentTimeMillisUnsafe();
        },
        onFailure: (failure) => {
          if (!failure.renewal && currentMessageId === messageId) read = false;
        },
      }),
    );
    Effect.runSync(fork(request));
  };

  /**
   * Ends the lease: the connection lets go, and without a live one, a read says so. A closed
   * workspace sends nothing: its socket's close ended the lease, and its session may be gone.
   */
  const release = () => {
    const messageId = currentMessageId;
    leaseVersion++;
    leaseAt = undefined;
    connection.hold(false);
    if (messageId && !connection.isLive() && connection.isOpen())
      void send(messageId, false, false).catch(() => {});
  };

  const sync = () => {
    if (!currentMessageId || !isForeground()) {
      if (holding) {
        release();
        holding = false;
      }
      return;
    }
    if (!connection.isOpen()) return;
    if (!read || !holding) lease(!read || skipped, false);
    if (holding) return;
    holding = true;
    connection.hold(true);
  };

  sync();

  const isViewing = () => !!currentMessageId && holding && isForeground();

  const tick = () => {
    if (!isViewing() || !read) return sync();
    if (!connection.isLive()) lease(false, true);
  };

  const cleanup = (stop: () => void) =>
    Effect.runSync(Scope.addFinalizer(scope, Effect.sync(stop)));
  cleanup(
    connection.watchLive(() => {
      if (isViewing()) lease(!read, read);
    }),
  );
  cleanup(listen(sync));
  cleanup(
    watchUnread(() => {
      if (skipped && isViewing()) lease(true, false);
    }),
  );
  Effect.runSync(
    fork(
      Effect.sync(tick).pipe(
        Effect.repeat(Schedule.spaced(leaseRenewal)),
        Effect.delay(leaseRenewal),
        Effect.provideService(Clock.Clock, clock),
      ),
    ),
  );

  return {
    update(nextMessageId: string | undefined) {
      if (nextMessageId === currentMessageId) return;
      if (!nextMessageId) {
        if (holding) {
          release();
          holding = false;
        }
        currentMessageId = undefined;
        read = false;
        skipped = false;
        return;
      }
      currentMessageId = nextMessageId;
      const fresh = isFreshLease() && !isUnread();
      read = fresh;
      skipped = fresh;
      sync();
    },
    stop() {
      Effect.runFork(Scope.close(scope, Exit.void));
      if (holding) {
        release();
        holding = false;
      }
    },
  };
}

/**
 * The realtime connection of the workspace as a pane's lease holder. It is live only while hints
 * keep the cache current and the connection can hold views. Holds and releases wait for the reads
 * sent before them, so the server ends a lease only after a read that started it.
 */
const liveDropMs = 5_000;

export function viewingConnection(
  organizationId: string,
  key: string,
  view: { conversationId: string; threadId?: string },
  queue: ReturnType<typeof createReadQueue>,
  { health = realtimeHealth, viewing = realtimeViewing, clock = Effect.runSync(Clock.Clock) } = {},
) {
  const isLive = () => health.isLive(organizationId) && viewing.isBound(organizationId);
  const held = { organizationId, conversationId: view.conversationId };
  return {
    isLive,
    isOpen: () => health.isOpen(organizationId),
    /**
     * Reports a new live connection at once, and a lost one once it stayed lost for
     * `liveDropMs` while the workspace is still open. Sign-out and a workspace switch end the
     * socket just before they close the workspace; the server keeps a held lease at least 10 s
     * past its last extension, so the wait loses nothing.
     */
    watchLive(changed: () => void) {
      let live = isLive();
      let dropped: Fiber.Fiber<void> | undefined;
      const cancelDrop = () => {
        if (dropped) Effect.runFork(Fiber.interrupt(dropped));
        dropped = undefined;
      };
      const unsubscribe = health.subscribe(() => {
        if (isLive() === live) return;
        live = !live;
        cancelDrop();
        if (live) return changed();
        dropped = Effect.runFork(
          Effect.gen(function* () {
            yield* Effect.sleep(liveDropMs);
            if (!isLive() && health.isOpen(organizationId)) changed();
          }).pipe(Effect.provideService(Clock.Clock, clock)),
        );
      });
      return () => {
        cancelDrop();
        unsubscribe();
      };
    },
    hold(hold: boolean) {
      return queue(hold ? "hold" : "release", () =>
        hold
          ? viewing.hold(key, queue, view.threadId ? { ...held, threadId: view.threadId } : held)
          : viewing.release(key, queue),
      );
    },
  };
}

function hasPaneUnread(rows: UnreadRows | undefined, conversationId: string, threadId?: string) {
  const row = rows?.find((item) => item.conversationId === conversationId);
  return threadId ? !!row?.unreadReplyThreadIds.includes(threadId) : !!row?.firstUnreadMessageId;
}

export function isPaneUnread(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  const { queryHash } = client.defaultQueryOptions(unreadCountsOptions(organizationId));
  return hasPaneUnread(
    client.getQueryCache().get<UnreadRows>(queryHash)?.state.data,
    conversationId,
    threadId,
  );
}

export function watchPaneUnread(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  return (unread: () => void) => {
    const check = (rows?: UnreadRows) => {
      if (hasPaneUnread(rows, conversationId, threadId)) unread();
    };
    // The unread update can arrive before the pane renders the new message.
    const cache = client.getQueryCache();
    const { queryHash } = client.defaultQueryOptions(unreadCountsOptions(organizationId));
    check(cache.get<UnreadRows>(queryHash)?.state.data);
    return cache.subscribe((event) => {
      if (
        event.type !== "updated" ||
        event.action.type !== "success" ||
        event.query.queryHash !== queryHash
      )
        return;
      const query = cache.get<UnreadRows>(queryHash);
      if (event.query === query) check(query.state.data);
    });
  };
}

export function useConversationRead(
  organizationId: string,
  conversationId: string,
  messageId?: string,
  threadId?: string,
) {
  const client = useQueryClient();
  const queue = useMemo(
    () => createReadQueue(() => realtimeHealth.isOpen(organizationId)),
    [organizationId],
  );
  const messageIdRef = useRef(messageId);
  const viewerRef = useRef<ReturnType<typeof viewConversation> | null>(null);

  useEffect(() => {
    messageIdRef.current = messageId;
    viewerRef.current?.update(messageId);
  }, [messageId]);

  useEffect(() => {
    const key = `${organizationId}:${conversationId}:${threadId ?? ""}`;
    const send = (targetMessageId: string, viewing: boolean, renewal = false) =>
      queue("read", async () => {
        const userId = currentViewerId(client);
        const result = await markConversationRead({
          data: {
            organizationId,
            conversationId,
            threadId,
            messageId: targetMessageId,
            viewing,
            ...(renewal && { renewal }),
          },
        });
        await reconcileReadChanges(client, organizationId, readChanges(result, conversationId), {
          userId,
        });
      });
    const viewer = viewConversation(send, {
      initialMessageId: messageIdRef.current,
      watchUnread: watchPaneUnread(client, organizationId, conversationId, threadId),
      isUnread: () => isPaneUnread(client, organizationId, conversationId, threadId),
      connection: viewingConnection(organizationId, key, { conversationId, threadId }, queue),
    });
    viewerRef.current = viewer;
    return () => {
      viewerRef.current = null;
      viewer.stop();
    };
  }, [client, organizationId, conversationId, threadId, queue]);
}
