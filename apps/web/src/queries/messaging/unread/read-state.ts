import {
  mutationOptions,
  MutationObserver,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { markConversationRead, unreadCounts } from "@/api/messaging/read-state";
import { queryKeys } from "@/queries/keys";
import { startRowPatch } from "@/queries/messaging/row-patch";
import { unreadRepliesByThread } from "@/queries/messaging/unread/unread-replies";
import { realtimeHealth } from "@/queries/realtime/health";
import { realtimeViewing } from "@/queries/realtime/viewing";
import { domainTargets, invalidateTargets } from "@/queries/targets";

export const unreadCountsOptions = (organizationId: string | null | undefined) =>
  queryOptions({
    queryKey: queryKeys.messageUnread(organizationId ?? ""),
    queryFn: organizationId
      ? ({ signal }) => unreadCounts({ data: { organizationId }, signal })
      : skipToken,
    retry: false,
  });

type UnreadRows = Awaited<ReturnType<typeof unreadCounts>>;

function unreadQuery(client: QueryClient, organizationId: string) {
  const { queryKey } = unreadCountsOptions(organizationId);
  return client.getQueryCache().find<UnreadRows>({ queryKey, exact: true });
}

/** Whether the loaded unread list is settled, so one conversation's row can be patched into it. */
export function canPatchUnread(client: QueryClient, organizationId: string) {
  const query = unreadQuery(client, organizationId);
  return (
    !!query &&
    query.state.status === "success" &&
    query.state.fetchStatus === "idle" &&
    !query.state.isInvalidated
  );
}

/**
 * Reads one conversation's unread row and writes it into the loaded list, instead of reading
 * every conversation again. Only the newest read of a conversation applies. Resolves false when
 * the read fails, is not applied, or the list started a read meanwhile, whose result may predate
 * this one.
 */
export async function patchConversationUnread(
  client: QueryClient,
  conversation: { organizationId: string; conversationId: string },
  {
    load = unreadCounts,
    shouldApply = () => true,
  }: { load?: typeof unreadCounts; shouldApply?: () => boolean } = {},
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
  return patch.apply(rows, shouldApply);
}

/**
 * Starts a patch of one conversation's unread row, before the read that returns the row. `apply`
 * writes the row unless the list started a read meanwhile, whose result may predate this one;
 * a newer patch of the conversation applies its own row instead.
 */
function unreadPatch(
  client: QueryClient,
  { organizationId, conversationId }: { organizationId: string; conversationId: string },
) {
  const query = unreadQuery(client, organizationId);
  if (!query) return undefined;
  const patch = startRowPatch(client, query, conversationId);
  return {
    stop: patch.stop,
    apply(rows: UnreadRows, shouldApply: () => boolean = () => true) {
      const settled = patch.settle(shouldApply);
      // A newer read of this conversation applies its own, newer row.
      if (settled !== "write") return settled === "newer";
      const next = rows.find((row) => row.conversationId === conversationId && row.unreadCount);
      client.setQueryData<UnreadRows>(query.queryKey, (current) => {
        if (!current) return current;
        const index = current.findIndex((row) => row.conversationId === conversationId);
        if (index < 0) return next ? [...current, next] : current;
        return next ? current.with(index, next) : current.toSpliced(index, 1);
      });
      return true;
    },
  };
}

export function useOpeningUnread(
  organizationId: string,
  conversationId: string,
  openThreadId?: string,
) {
  const unread = useQuery(unreadCountsOptions(organizationId));
  const [opening, setOpening] = useState<{
    conversationId: string;
    messageId: string | null;
    replyThreadIds: string[];
    openedThreadIds: string[];
  }>();
  const row = unread.data?.find((item) => item.conversationId === conversationId);
  if (opening?.conversationId === conversationId) {
    if (openThreadId && !opening.openedThreadIds.includes(openThreadId))
      setOpening({ ...opening, openedThreadIds: [...opening.openedThreadIds, openThreadId] });
    return {
      ready: true,
      messageId: opening.messageId,
      unreadReplies: unreadRepliesByThread({
        opening: opening.replyThreadIds,
        live: row?.unreadReplyThreadIds ?? [],
        opened: opening.openedThreadIds,
        openThreadId,
      }),
    };
  }
  if (unread.isPending)
    return { ready: false, messageId: null, unreadReplies: new Map<string, number>() };
  const messageId = row?.firstUnreadMessageId ?? null;
  const replyThreadIds = row?.unreadReplyThreadIds ?? [];
  setOpening({
    conversationId,
    messageId,
    replyThreadIds,
    openedThreadIds: openThreadId ? [openThreadId] : [],
  });
  return {
    ready: true,
    messageId,
    unreadReplies: unreadRepliesByThread({
      opening: replyThreadIds,
      live: replyThreadIds,
      opened: [],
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
  return invalidateTargets(client, [
    ...(moved ? domainTargets("messaging", organizationId, undefined, "read") : []),
    ...(cleared ? domainTargets("notifications", organizationId) : []),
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
  live = realtimeHealth.isLive(organizationId),
  read = markConversationRead,
) {
  return mutationOptions({
    mutationKey: conversationReadKey(organizationId),
    // Offline, the read fails at once, as the lease renewals do; it does not wait to resume.
    networkMode: "always",
    mutationFn: async (data: ReadInput) => {
      const conversation = { organizationId, conversationId: data.conversationId };
      const patch = canPatchUnread(client, organizationId)
        ? unreadPatch(client, conversation)
        : undefined;
      let result: Awaited<ReturnType<typeof markConversationRead>>;
      try {
        result = await read({ data: { ...data, organizationId } });
      } catch (error) {
        patch?.stop();
        throw error;
      }
      if (!("unread" in result)) {
        patch?.stop();
        return { ...result, patched: !result.moved };
      }
      const rows = result.unread ? [result.unread] : [];
      return { ...result, patched: patch?.apply(rows) ?? false };
    },
    onSuccess: (result) => {
      if (live) return;
      void invalidateTargets(client, [
        ...(result.patched ? [] : [{ queryKey: queryKeys.messageUnread(organizationId) }]),
        ...(result.cleared ? domainTargets("notifications", organizationId) : []),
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
    watchUnread = () => () => {},
    now = Date.now,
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
    watchUnread?: (unread: () => void) => () => void;
    now?: () => number;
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
  } = {},
) {
  const lease = (viewing: boolean, first = false, renewal = false) => {
    if (!viewing) reader.lease = undefined;
    const sent = send(viewing, first, renewal);
    void sent.then(
      () => {
        reader.lease = viewing ? { key, at: now() } : undefined;
      },
      () => {},
    );
    return sent;
  };
  let holding = false;
  if (reader.handover?.key === key) {
    reader.handover.keep();
    holding = true;
  }
  const age = reader.lease?.key === key ? now() - reader.lease.at : Infinity;
  // The lease the server held when this message arrived already read it. A live connection
  // keeps the lease without renewals; if it lapsed anyway, the unread row shows it below.
  const fresh = holding && (connection.isLive() || age < leaseRenewal);
  let read = fresh;
  let skipped = fresh;
  /**
   * Ends the lease: the connection lets go, and without a live one, a read says so. A closed
   * workspace sends nothing: its socket's close ended the lease, and its session may be gone.
   */
  const release = () => {
    connection.hold(false);
    if (!connection.isLive() && connection.isOpen()) void lease(false).catch(() => {});
  };
  const sync = () => {
    if (!isForeground()) {
      if (holding) release();
      holding = false;
      return;
    }
    if (!read) {
      read = true;
      lease(true, true).catch(() => {
        read = false;
      });
    } else if (!holding) void lease(true).catch(() => {});
    holding = true;
    connection.hold(true);
  };
  sync();
  const tick = () => {
    if (!holding || !isForeground()) return sync();
    // A live connection keeps the lease: no request. A closed workspace renews nothing.
    if (connection.isLive() || !connection.isOpen()) return;
    // Once this message was read, or arrived under the lease, a renewal only extends the lease.
    void lease(true, false, read).catch(() => {});
  };
  // When the connection comes or goes, renew once: a new socket keeps only a live lease, and
  // without one the periodic renewal takes over from the server.
  const unwatchLive = connection.watchLive(() => {
    if (holding && isForeground() && connection.isOpen())
      void lease(true, false, read).catch(() => {});
  });
  let renew: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(
    () => {
      tick();
      renew = setInterval(tick, leaseRenewal);
    },
    fresh ? leaseRenewal - age : leaseRenewal,
  );
  const unlisten = listen(sync);
  const unwatch = watchUnread(() => {
    if (!skipped || !holding || !isForeground()) return;
    skipped = false;
    void lease(true, true).catch(() => {});
  });
  return () => {
    clearTimeout(first);
    clearInterval(renew);
    unlisten();
    unwatch();
    unwatchLive();
    if (!holding) return;
    // The next newest message of the same timeline or thread keeps the lease. Effects for it
    // run before this microtask; otherwise the pane closed or moved, so the lease ends.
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
  queue: { current: Promise<unknown> },
  { health = realtimeHealth, viewing = realtimeViewing } = {},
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
      let dropped: ReturnType<typeof setTimeout> | undefined;
      const unsubscribe = health.subscribe(() => {
        if (isLive() === live) return;
        live = !live;
        clearTimeout(dropped);
        if (live) return changed();
        dropped = setTimeout(() => {
          if (!isLive() && health.isOpen(organizationId)) changed();
        }, liveDropMs);
      });
      return () => {
        clearTimeout(dropped);
        unsubscribe();
      };
    },
    hold(hold: boolean) {
      queue.current = queue.current.then(() =>
        hold
          ? viewing.hold(key, view.threadId ? { ...held, threadId: view.threadId } : held)
          : viewing.release(key),
      );
    },
  };
}

export function useConversationRead(
  organizationId: string,
  conversationId: string,
  messageId?: string,
  threadId?: string,
) {
  const client = useQueryClient();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const reader = useRef<ConversationReader>({});
  useEffect(() => {
    if (!messageId) return;
    const key = `${organizationId}:${conversationId}:${threadId ?? ""}`;
    const send = (viewing: boolean, first = false, renewal = false) => {
      const data = { conversationId, threadId, messageId, viewing, ...(renewal && { renewal }) };
      const sent = queue.current.then(() =>
        first
          ? new MutationObserver(client, conversationReadOptions(client, organizationId)).mutate(
              data,
            )
          : markConversationRead({ data: { ...data, organizationId } }),
      );
      queue.current = sent.catch(() => {});
      return sent.then(() => {});
    };
    // A new message's hint reads this conversation's unread row into the loaded list.
    const watchUnread = (unread: () => void) =>
      client.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        if (event.query !== unreadQuery(client, organizationId)) return;
        // SAFETY: the query found by the unread key holds the unread rows.
        const rows = event.query.state.data as UnreadRows | undefined;
        const row = rows?.find((item) => item.conversationId === conversationId);
        const here = threadId
          ? row?.unreadReplyThreadIds.includes(threadId)
          : !!row?.firstUnreadMessageId;
        if (here) unread();
      });
    return viewConversation(reader.current, key, send, {
      watchUnread,
      connection: viewingConnection(organizationId, key, { conversationId, threadId }, queue),
    });
  }, [client, organizationId, conversationId, threadId, messageId]);
}
