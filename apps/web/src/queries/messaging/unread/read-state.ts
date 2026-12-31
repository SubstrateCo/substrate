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
import {
  notificationReaderId,
  notificationReadTargets,
} from "@/queries/context/notifications/read-targets";
import { queryKeys } from "@/queries/keys";
import { startRowPatch } from "@/queries/messaging/row-patch";
import { unreadRepliesByThread } from "@/queries/messaging/unread/unread-replies";
import { realtimeHealth } from "@/queries/realtime/health";
import { realtimeViewing } from "@/queries/realtime/viewing";
import { domainTargets, invalidateTargets } from "@/queries/targets";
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
  { load, shouldApply }: { load: typeof unreadCounts; shouldApply?: () => boolean },
): Promise<boolean> {
  const patch = unreadPatch(client, conversation);
  if (!patch) return false;
  let rows: UnreadRows;
  try {
    rows = await load({ data: conversation });
  } catch {
    patch.stop();
    return false;
  }
  return patch.apply(rows, shouldApply) !== "skip";
}

/**
 * Starts an unread-row patch before its read. `apply` returns the row patch disposition.
 */
function unreadPatch(
  client: QueryClient,
  { organizationId, conversationId }: { organizationId: string; conversationId: string },
) {
  const query = settledUnreadQuery(client, organizationId);
  if (!query) return undefined;
  const patch = startRowPatch(client, query, conversationId);
  return {
    stop: patch.stop,
    apply(rows: UnreadRows, shouldApply: () => boolean = () => true) {
      const settled = patch.settle(shouldApply);
      if (settled !== "write") return settled;
      const next = rows.find((row) => row.conversationId === conversationId && row.unreadCount);
      client.setQueryData<UnreadRows>(query.queryKey, (current) => {
        if (!current) return current;
        const index = current.findIndex((row) => row.conversationId === conversationId);
        if (index < 0) return next ? [...current, next] : undefined;
        if (next && replaceEqualDeep(current[index], next) === current[index]) return undefined;
        return next ? current.with(index, next) : current.toSpliced(index, 1);
      });
      return settled;
    },
  };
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

/** A read moved the unread marker or cleared notifications. */
export function invalidateReadState(
  client: QueryClient,
  organizationId: string,
  { moved, cleared }: { moved: boolean; cleared: boolean },
) {
  // Sidebar failures also reconcile their optimistic changes while live.
  const userId =
    cleared && !realtimeHealth.isLive(organizationId) ? notificationReaderId(client) : undefined;
  return invalidateTargets(client, [
    ...(moved ? domainTargets("messaging", organizationId, undefined, "read") : []),
    ...(cleared ? notificationReadTargets(organizationId, userId) : []),
  ]);
}

type ReadInput = Omit<Parameters<typeof markConversationRead>[0]["data"], "organizationId">;

/** The mutation key of a pane's first read, which its realtime echo matches. */
export const conversationReadKey = (organizationId: string) =>
  [...queryKeys.messageUnread(organizationId), "read"] as const;

/**
 * The first read of a pane. A read that moves the position returns the conversation's unread row
 * after its commit, which is written into the loaded list, so patched reads nothing more and its
 * echo skips the unread row. Without a loaded, settled list the read refreshes the list once it
 * commits, or lets its echo do that while realtime is live. The notifications hint refreshes
 * notifications while realtime is live; otherwise the read does.
 */
export function conversationReadOptions(
  client: QueryClient,
  organizationId: string,
  live?: boolean,
  read = markConversationRead,
) {
  return mutationOptions({
    mutationKey: conversationReadKey(organizationId),
    networkMode: "always",
    onMutate: () => notificationReaderId(client),
    mutationFn: async (data: ReadInput) => {
      const patch = unreadPatch(client, { organizationId, conversationId: data.conversationId });
      let result: Awaited<ReturnType<typeof markConversationRead>>;
      try {
        result = await read({ data: { ...data, organizationId } });
      } catch (error) {
        patch?.stop();
        throw error;
      }
      if (!("unread" in result)) {
        patch?.stop();
        return { ...result, patched: false, refresh: result.moved };
      }
      const rows = result.unread ? [result.unread] : [];
      // A newer recount may have sampled the row before this read committed.
      const disposition = patch?.apply(rows);
      const patched = disposition === "write";
      // An early echo can already have reconciled the row while realtime was reconnecting.
      if (disposition === "newer" && !(live ?? realtimeHealth.isLive(organizationId))) {
        const current = client
          .getQueryData(unreadCountsOptions(organizationId).queryKey)
          ?.find((row) => row.conversationId === data.conversationId);
        return { ...result, patched, refresh: replaceEqualDeep(current, rows[0]) !== current };
      }
      return { ...result, patched, refresh: !patched };
    },
    onSuccess: (result, _data, userId) => {
      if (live ?? realtimeHealth.isLive(organizationId)) return;
      void invalidateTargets(client, [
        ...(result.refresh ? [{ queryKey: queryKeys.messageUnread(organizationId) }] : []),
        ...(result.cleared ? notificationReadTargets(organizationId, userId) : []),
      ]);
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

/** What a pane's reads share across its newest messages. */
export interface ConversationReader {
  handover?: { key: string; keep: () => void };
  /** When a viewing lease on `key` last succeeded, on this device's clock. */
  lease?: { key: string; at: number };
}

/**
 * Reads the newest message of one timeline or thread while the pane is in the foreground, and
 * holds a viewing lease on it. The server reads each message that arrives under a fresh lease for
 * the viewer, so a new message read under the lease sends nothing. While realtime is live, the
 * connection holds the lease: the server keeps it alive while it hears from the socket and ends
 * it when the pane lets go or the socket closes, so the pane sends no renewal. Otherwise the pane
 * renews it every 30 s, and the next renewal carries a skipped read. The lease is per person, so
 * another device can end it; when the unread row then shows this pane's timeline or thread
 * unread, the skipped read is sent at once. Returns a function that stops viewing.
 */
export function viewConversation(
  reader: ConversationReader,
  key: string,
  /** `renewal` repeats a read of this message, only to renew its lease. */
  send: (viewing: boolean, first?: boolean, renewal?: boolean) => Promise<void>,
  {
    isForeground = foreground,
    listen = listenForeground,
    watchUnread,
    clock = Effect.runSync(Clock.Clock),
    connection = {
      isLive: () => false,
      isOpen: () => true,
      watchLive: () => () => {},
      hold: () => {},
    },
  }: {
    isForeground?: () => boolean;
    listen?: (sync: () => void) => () => void;
    /** Calls `unread` when the unread row shows this pane's timeline or thread unread. */
    watchUnread: (unread: () => void) => () => void;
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
  let holding = false;
  if (reader.handover?.key === key) {
    reader.handover.keep();
    holding = true;
  }
  const age =
    reader.lease?.key === key ? clock.currentTimeMillisUnsafe() - reader.lease.at : Infinity;
  const fresh = holding && reader.lease?.key === key && (connection.isLive() || age < leaseRenewal);
  let read = fresh;
  let skipped = fresh;
  // The socket can maintain a confirmed lease, but cannot establish one on its own.
  const lease = (first = false, renewal = false) => {
    if (!connection.isOpen()) return;
    if (first) {
      skipped = false;
      read = true;
      reader.lease = undefined;
    }
    const request = Effect.tryPromise({
      try: () => send(true, first, renewal),
      catch: (cause) => ({ _tag: "ConversationReadFailed" as const, cause, renewal }),
    }).pipe(
      Effect.match({
        onSuccess: () => {
          if (holding) reader.lease = { key, at: clock.currentTimeMillisUnsafe() };
        },
        onFailure: (failure) => {
          if (!failure.renewal) read = false;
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
    if (reader.lease?.key === key) reader.lease = undefined;
    connection.hold(false);
    if (!connection.isLive() && connection.isOpen()) void send(false).catch(() => {});
  };
  const sync = () => {
    if (!isForeground()) {
      if (holding) release();
      holding = false;
      return;
    }
    if (!connection.isOpen()) return;
    if (!read || !holding) lease(!read || skipped);
    if (holding) return;
    holding = true;
    connection.hold(true);
  };
  sync();
  const tick = () => {
    if (!holding || !isForeground() || !read) return sync();
    if (!connection.isLive()) lease(false, true);
  };
  const cleanup = (stop: () => void) =>
    Effect.runSync(Scope.addFinalizer(scope, Effect.sync(stop)));
  cleanup(
    connection.watchLive(() => {
      if (holding && isForeground()) lease(!read, read);
    }),
  );
  cleanup(listen(sync));
  cleanup(
    watchUnread(() => {
      if (skipped && holding && isForeground()) lease(true);
    }),
  );
  Effect.runSync(
    fork(
      Effect.sync(tick).pipe(
        Effect.repeat(Schedule.spaced(leaseRenewal)),
        Effect.delay(fresh && age < leaseRenewal ? leaseRenewal - age : leaseRenewal),
        Effect.provideService(Clock.Clock, clock),
      ),
    ),
  );
  return () => {
    Effect.runFork(Scope.close(scope, Exit.void));
    if (!holding) return;
    let kept = false;
    reader.handover = { key, keep: () => (kept = true) };
    queueMicrotask(() => {
      if (reader.handover?.key === key) reader.handover = undefined;
      if (!kept) release();
    });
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

export function watchPaneUnread(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  return (unread: () => void) => {
    const check = (rows?: UnreadRows) => {
      const row = rows?.find((item) => item.conversationId === conversationId);
      const here = threadId
        ? row?.unreadReplyThreadIds.includes(threadId)
        : !!row?.firstUnreadMessageId;
      if (here) unread();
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
  const reader = useRef<ConversationReader>({});
  useEffect(() => {
    if (!messageId) return;
    const key = `${organizationId}:${conversationId}:${threadId ?? ""}`;
    const send = (viewing: boolean, first = false, renewal = false) => {
      const data = { conversationId, threadId, messageId, viewing, ...(renewal && { renewal }) };
      return queue("read", async () => {
        if (first)
          return client
            .getMutationCache()
            .build(client, conversationReadOptions(client, organizationId))
            .execute(data);
        const userId = notificationReaderId(client);
        const result = await markConversationRead({ data: { ...data, organizationId } });
        if (result.cleared && !realtimeHealth.isLive(organizationId))
          void invalidateTargets(client, notificationReadTargets(organizationId, userId));
      });
    };
    return viewConversation(reader.current, key, send, {
      watchUnread: watchPaneUnread(client, organizationId, conversationId, threadId),
      connection: viewingConnection(organizationId, key, { conversationId, threadId }, queue),
    });
  }, [client, organizationId, conversationId, threadId, messageId, queue]);
}
