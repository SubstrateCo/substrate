import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";

import { Fragment, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { MessageListRow } from "./message-list-row";
import type { Message } from "@/api/messaging/requests";
import { usePendingAgentReply } from "@/components/agent-work/conversation/agent-work-context";
import { actorNames, listNames } from "@/components/messaging/messages/list/actor-names";
import { timelineRows } from "@/components/messaging/messages/list/message-grouping";
import { MessageRun } from "@/components/messaging/messages/list/message-run";
import { messageAuthor } from "@/components/messaging/messages/message-author";
import {
  HistoryEdgeContent,
  type HistoryEdge,
} from "@/components/messaging/messages/message-history";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatDayLabel, isSameDay } from "@/lib/format/date";
import { messagePageOptions } from "@/queries/context/links";
import { ArrowDown, ArrowUp } from "lucide-react";

export function MessageList({
  messages,
  conversationId,
  onThread,
  header,
  footer,
  previousDate,
  olderPage = false,
  sending = false,
  canPost = true,
  canMoveThreads = false,
  firstUnreadMessageId,
  unreadReplies,
  positionReady = true,
  openingPosition = "unread",
  onLatestVisibleChange,
  older,
  newer,
  beginning,
  itemsLabel = "messages",
}: {
  messages: Message[];
  conversationId: string;
  onThread?: (id: string) => void;
  header?: ReactNode;
  footer?: ReactNode;
  /** The history edges. Each loads its next page when the reader scrolls near it. */
  older?: HistoryEdge;
  newer?: HistoryEdge;
  /** Shown above the oldest message once no older message is left. */
  beginning?: ReactNode;
  itemsLabel?: "messages" | "replies";
  previousDate?: Message["createdAt"];
  olderPage?: boolean;
  sending?: boolean;
  canPost?: boolean;
  /** Top-level messages can move, with their replies, to another channel. */
  canMoveThreads?: boolean;
  firstUnreadMessageId?: string | null;
  unreadReplies?: ReadonlyMap<string, number>;
  positionReady?: boolean;
  openingPosition?: "unread" | "latest";
  onLatestVisibleChange?: (visible: boolean) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const context = useQuery({
    ...messagePageOptions(
      organizationId,
      conversationId,
      messages.map((message) => message.id),
    ),
    // A loaded page adds messages; the shown ones keep their context while it loads.
    placeholderData: keepPreviousData,
  });
  const contextById = new Map(context.data?.map((row) => [row.messageId, row]));
  const presence = useActorPresence(
    messages
      .filter((message) => message.authorType === "human")
      .map((message) => message.authorActorEntityId),
  );
  const pendingAgentReply = usePendingAgentReply();
  const lastId = messages.at(-1)?.id;
  const container = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const measuredSize = useRef({ scrollHeight: 0, clientHeight: 0, clientWidth: 0 });
  const readingAnchor = useRef<{ node: HTMLElement; top: number } | null>(null);
  const positioned = useRef(false);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [unreadAbove, setUnreadAbove] = useState(false);
  const showedOlderPage = useRef(olderPage);
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(() => new Set());
  const linkedMessageId = useSearch({ strict: false, select: (search) => search.messageId });
  const measure = () => {
    const node = container.current;
    if (!node) return;
    measuredSize.current = {
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      clientWidth: node.clientWidth,
    };
    const below = node.scrollHeight - node.scrollTop - node.clientHeight;
    // The end of an older window is not the latest message, so it is not followed.
    follow.current = below < 100 && !olderPage;
    if (positioned.current) {
      const reach = node.clientHeight * loadReach;
      if (older?.status === "more" && node.scrollTop < reach) older.onLoad();
      if (newer?.status === "more" && below < reach) newer.onLoad();
    }
    const divider = node.querySelector<HTMLElement>("[data-unread-divider]");
    setUnreadAbove(
      !!divider && divider.getBoundingClientRect().bottom < node.getBoundingClientRect().top,
    );
    readingAnchor.current = follow.current ? null : readAnchor(node, readingAnchor.current);
    setAway(!follow.current);
    if (follow.current) setUnseen(false);
    onLatestVisibleChange?.(follow.current);
  };
  const scrollToLatest = () => {
    if (container.current) container.current.scrollTop = container.current.scrollHeight;
  };
  const scrollToUnread = () => {
    const node = container.current;
    const divider = node?.querySelector<HTMLElement>("[data-unread-divider]");
    if (!node || !divider) return;
    node.scrollTop += divider.getBoundingClientRect().top - node.getBoundingClientRect().top;
    measure();
  };
  const restorePosition = () => {
    const node = container.current;
    if (!node) return;
    if (follow.current) scrollToLatest();
    else {
      const anchor = readingAnchor.current;
      if (anchor && node.contains(anchor.node))
        node.scrollTop +=
          anchor.node.getBoundingClientRect().top - node.getBoundingClientRect().top - anchor.top;
    }
  };
  const onScroll = () => {
    const node = container.current;
    if (!node) return;
    const previous = measuredSize.current;
    // Browser scroll anchoring can emit a scroll before ResizeObserver sees the new layout.
    // Restore before measuring, so reflow does not replace the reading anchor or follow state.
    if (
      previous.scrollHeight !== node.scrollHeight ||
      previous.clientHeight !== node.clientHeight ||
      previous.clientWidth !== node.clientWidth
    )
      restorePosition();
    measure();
  };
  const position = useEffectEvent(() => {
    const node = container.current;
    if (!node || !positionReady) return;
    if (!positioned.current) {
      positioned.current = true;
      const divider =
        openingPosition === "unread"
          ? node.querySelector<HTMLElement>("[data-unread-divider]")
          : null;
      const lastRow = messageArticles(node).at(-1);
      if (divider)
        node.scrollTop += divider.getBoundingClientRect().top - node.getBoundingClientRect().top;
      // Placeholders for newer messages sit below an older window: open at its last message.
      else if (olderPage && lastRow)
        node.scrollTop +=
          lastRow.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom;
      else node.scrollTop = node.scrollHeight;
    } else if (follow.current) node.scrollTop = node.scrollHeight;
    else if (!olderPage && !showedOlderPage.current) setUnseen(true);
    // Setting the same scroll position fires no scroll event, so measure here too.
    measure();
  });
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Position only when the newest message changes or the first position becomes known.
  useLayoutEffect(() => position(), [lastId, positionReady]);
  useLayoutEffect(() => {
    showedOlderPage.current = olderPage;
  });
  const checkEdges = useEffectEvent(() => {
    if (positioned.current) onScroll();
  });
  // An edge that can load again, as after a page loads, loads at once if the reader is near it.
  // A loaded page may have just changed the layout, so this restores the position first.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Check only when an edge's status changes.
  useLayoutEffect(() => checkEdges(), [older?.status, newer?.status]);
  const followLatest = useEffectEvent(() => {
    scrollToLatest();
    measure();
  });
  useLayoutEffect(() => {
    if (sending) followLatest();
  }, [sending]);
  const resize = useEffectEvent(() => {
    if (!positioned.current) return;
    restorePosition();
    measure();
  });
  useLayoutEffect(() => {
    const node = container.current;
    const body = content.current;
    if (!node || !body) return;
    const observer = new ResizeObserver(() => resize());
    observer.observe(body);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const showLatest = away && !olderPage;
  const showUnread = !away && !olderPage && openingPosition === "latest" && unreadAbove;
  // A deleted message stays out of a collapsed run when it is something to reach: it has
  // thread replies, a link targets it, or the unread divider sits on it.
  const pinned = (message: Message) =>
    message.replyCount > 0 || message.id === linkedMessageId || message.id === firstUnreadMessageId;
  // A linked settled message stays open, so the link lands on its text.
  const settled = (message: Message) => !!message.settledAt && message.id !== linkedMessageId;
  const previousIds = new Map(
    messages.map((message, index) => [message.id, messages[index - 1]?.id]),
  );
  const toggleRun = (id: string, open: boolean) =>
    setOpenRuns((current) => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  const runAuthors = (authors: Message[]) =>
    authors.map((author) => ({ key: author.id, actor: messageAuthor(author) }));
  const settlers = (rows: { message: Message }[]) =>
    listNames([
      ...new Set(
        rows.flatMap(({ message }) => (message.settledByName ? [message.settledByName] : [])),
      ),
    ]);
  const unreadIn = (rows: { message: Message }[]) =>
    rows.reduce((total, { message }) => total + (unreadReplies?.get(message.id) ?? 0), 0);
  const item = ({ message, grouped }: { message: Message; grouped: boolean }) => (
    <MessageListRow
      message={message}
      authorPresence={
        message.authorType === "human"
          ? (presence[message.authorActorEntityId] ?? "unknown")
          : undefined
      }
      grouped={grouped && !pendingAgentReply(previousIds.get(message.id) ?? "")}
      onThread={onThread}
      unreadReplies={unreadReplies?.get(message.id)}
      canPost={canPost}
      canMoveThread={canMoveThreads}
      context={contextById.get(message.id)}
      contextLoading={
        context.isPending || (context.isPlaceholderData && !contextById.has(message.id))
      }
      contextError={context.error}
      onContextRetry={context.refetch}
    />
  );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={container}
        role="log"
        aria-label="Messages"
        className="isolate min-h-0 flex-1 overflow-y-auto pt-4 pb-3"
        onScroll={onScroll}
      >
        <div ref={content}>
          {header}
          {older && (
            <HistoryEdgeContent edge={older} label={`older ${itemsLabel}`} end={beginning} />
          )}
          {timelineRows(messages, pinned, settled).map((entry, index) => {
            const first = entry.kind === "message" ? entry.message : entry.rows[0]!.message;
            return (
              <Fragment key={entry.kind === "message" ? entry.message.id : `run:${entry.id}`}>
                {entry.newDay &&
                  !(index === 0 && previousDate && isSameDay(previousDate, first.createdAt)) && (
                    <div
                      role="separator"
                      aria-label={formatDayLabel(first.createdAt)}
                      className="flex items-center gap-3 px-4 pt-3 pb-1"
                    >
                      <span aria-hidden="true" className="h-px flex-1 bg-border" />
                      <span
                        aria-hidden="true"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        {formatDayLabel(first.createdAt)}
                      </span>
                      <span aria-hidden="true" className="h-px flex-1 bg-border" />
                    </div>
                  )}
                {first.id === firstUnreadMessageId && (
                  <div
                    role="separator"
                    aria-label="New messages"
                    data-unread-divider=""
                    className="flex items-center gap-3 px-4 pt-3 pb-1"
                  >
                    <span aria-hidden="true" className="h-px flex-1 bg-primary" />
                    <span aria-hidden="true" className="text-xs font-medium text-primary">
                      New
                    </span>
                    <span aria-hidden="true" className="h-px flex-1 bg-primary" />
                  </div>
                )}
                {entry.kind === "message" && item(entry)}
                {entry.kind === "settled-run" && (
                  <MessageRun
                    title={
                      entry.rows.length === 1
                        ? "1 settled thread"
                        : `${entry.rows.length} settled threads`
                    }
                    description={`Settled by ${settlers(entry.rows)}`}
                    createdAt={first.createdAt}
                    authors={runAuthors(entry.authors)}
                    unread={unreadIn(entry.rows)}
                    open={openRuns.has(entry.id)}
                    onOpenChange={(open) => toggleRun(entry.id, open)}
                  >
                    {entry.rows.map((row) => (
                      <Fragment key={row.message.id}>{item(row)}</Fragment>
                    ))}
                  </MessageRun>
                )}
                {entry.kind === "deleted-run" && (
                  <MessageRun
                    title={`${entry.rows.length} deleted messages`}
                    description={`Deleted by ${actorNames(runAuthors(entry.authors))}`}
                    createdAt={first.createdAt}
                    authors={runAuthors(entry.authors)}
                    open={openRuns.has(entry.id)}
                    onOpenChange={(open) => toggleRun(entry.id, open)}
                  >
                    {entry.rows.map((row) => (
                      <Fragment key={row.message.id}>{item(row)}</Fragment>
                    ))}
                  </MessageRun>
                )}
              </Fragment>
            );
          })}
          {newer && <HistoryEdgeContent edge={newer} label={`newer ${itemsLabel}`} />}
        </div>
      </div>
      {(footer || (showLatest && unseen)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          {footer}
          {showLatest && unseen && (
            <span className="pointer-events-auto rounded-md shadow-floating">
              <Button type="button" variant="outline" size="sm" onClick={scrollToLatest}>
                <ArrowDown aria-hidden="true" /> New messages
              </Button>
            </span>
          )}
        </div>
      )}
      {showLatest && !unseen && (
        <span className="absolute right-4 bottom-3 rounded-md shadow-floating">
          <Button type="button" variant="outline" size="sm" onClick={scrollToLatest}>
            <ArrowDown aria-hidden="true" /> Jump to latest
          </Button>
        </span>
      )}
      {showUnread && (
        <span className="absolute right-4 bottom-3 rounded-md shadow-floating">
          <Button type="button" variant="outline" size="sm" onClick={scrollToUnread}>
            <ArrowUp aria-hidden="true" /> Jump to first unread
          </Button>
        </span>
      )}
    </div>
  );
}

/** How near an edge, in viewport heights, the next page starts to load. */
const loadReach = 1.5;

/** The shown messages, without the placeholders that stand in for unloaded ones. */
function messageArticles(node: HTMLElement) {
  return [...node.querySelectorAll<HTMLElement>("article")].filter(
    (row) => !row.closest("[data-history-placeholder]"),
  );
}

function readAnchor(node: HTMLElement, previous: { node: HTMLElement; top: number } | null) {
  const viewport = node.getBoundingClientRect();
  if (previous && node.contains(previous.node)) {
    const bounds = previous.node.getBoundingClientRect();
    const top = bounds.top - viewport.top;
    if (top >= 0 && bounds.top < viewport.bottom && Math.abs(top - previous.top) < 0.5)
      return { node: previous.node, top };
  }
  let clipped: { node: HTMLElement; top: number } | null = null;
  for (const row of messageArticles(node)) {
    const bounds = row.getBoundingClientRect();
    // With only placeholders in view, the first message below still holds the position.
    if (bounds.top >= viewport.bottom)
      return clipped ?? { node: row, top: bounds.top - viewport.top };
    if (bounds.top >= viewport.top) return { node: row, top: bounds.top - viewport.top };
    if (bounds.bottom > viewport.top) clipped = { node: row, top: bounds.top - viewport.top };
  }
  return clipped;
}
