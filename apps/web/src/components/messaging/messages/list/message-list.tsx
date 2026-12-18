import {
  Fragment,
  memo,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { MessageItem } from "../item/message-item";
import { MessageSkeletons } from "../message-loading";
import type { HistoryEdge, MessageHistory } from "../use-message-history";
import { messageArticles, readAnchor, type ReadingAnchor } from "./reading-anchor";
import type { MessagePageContext } from "@/api/context/links";
import type { Message } from "@/api/messaging/requests";
import { usePendingAgentReply } from "@/components/agent-work/conversation/agent-work-context";
import { ErrorState } from "@/components/feedback/states/error-state";
import { QuickReactionProvider } from "@/components/messaging/composer/emoji/emoji-picker";
import { messageRows, timelineRows } from "@/components/messaging/messages/list/message-grouping";
import { MessageRun } from "@/components/messaging/messages/list/message-run";
import { useMessageContexts } from "@/components/messaging/messages/use-message-contexts";
import { Button } from "@/components/ui/button";
import { formatDayLabel, isSameDay } from "@/lib/format/date";
import type { ConversationOpeningPosition } from "@/lib/messaging/conversations";
import { messageContextIds } from "@/queries/context/links";
import { ArrowDown, ArrowUp } from "lucide-react";

/** How near an edge, in viewport heights, the next page starts to load. */
const loadReach = 1.5;

type RowState = { previousId: string | undefined; arriving: boolean };
type RowSnapshot = {
  messages: readonly { id: string }[];
  conversationId: string;
  watching: boolean;
  rows: Map<string, RowState>;
};

function snapshotRows(
  messages: readonly { id: string }[],
  conversationId: string,
  watching: boolean,
  previous?: RowSnapshot,
): RowSnapshot {
  const canArrive = previous?.conversationId === conversationId && previous.watching && watching;
  const lastId = previous?.messages.at(-1)?.id;
  let afterTail = lastId === undefined;
  const rows = new Map<string, RowState>();
  for (const [index, message] of messages.entries()) {
    rows.set(message.id, {
      previousId: messages[index - 1]?.id,
      arriving: !!canArrive && afterTail && !previous!.rows.has(message.id),
    });
    if (message.id === lastId) afterTail = true;
  }
  return { messages, conversationId, watching, rows };
}

function useMessageRows(
  messages: readonly { id: string }[],
  conversationId: string,
  watching: boolean,
) {
  const [observed, setObserved] = useState(() => snapshotRows(messages, conversationId, watching));
  if (
    observed.messages === messages &&
    observed.conversationId === conversationId &&
    observed.watching === watching
  )
    return observed.rows;
  const next = snapshotRows(messages, conversationId, watching, observed);
  setObserved(next);
  return next.rows;
}

const MessageListRow = memo(function MessageListRow({
  context,
  contextLoading,
  contextError,
  onContextRetry,
  ...item
}: Omit<ComponentProps<typeof MessageItem>, "context" | "threadRoot"> & {
  context?: MessagePageContext;
  contextLoading: boolean;
  contextError: Error | null;
  onContextRetry: () => void;
}) {
  return (
    <MessageItem
      {...item}
      context={{
        data: context,
        loading: contextLoading,
        error: contextError,
        onRetry: onContextRetry,
      }}
    />
  );
});

function HistoryEdgeContent({ edge, label }: { edge: HistoryEdge; label: string }) {
  if (edge.status === "end") return null;
  if (edge.status === "error")
    return (
      <div className="px-4 py-2">
        <ErrorState variant="compact" title={`Couldn’t load ${label}`} onRetry={edge.onLoad} />
      </div>
    );
  const rows = (
    <div aria-hidden="true" data-history-placeholder="">
      <MessageSkeletons count={3} />
    </div>
  );
  return edge.status === "more" ? (
    rows
  ) : (
    <div role="status" aria-label={`Loading ${label}`}>
      {rows}
    </div>
  );
}

export function MessageList({
  messages,
  conversationId,
  onThread,
  activeThreadId,
  linkedMessageId,
  highlightedMessageId,
  header,
  footer,
  previousDate,
  history,
  jumpLabel = "Back to latest",
  olderPage: olderPageProp,
  sending: sendingProp,
  canPost = true,
  readOnly = false,
  canMoveThreads = false,
  firstUnreadMessageId,
  unreadReplies,
  positionReady = true,
  openingPosition = "unread",
  onLatestVisibleChange,
  older: olderProp,
  newer: newerProp,
  itemsLabel = "messages",
}: {
  messages: Message[];
  conversationId: string;
  onThread?: (id: string) => void;
  activeThreadId?: string;
  linkedMessageId?: string;
  highlightedMessageId?: string;
  header?: ReactNode;
  footer?: ReactNode;
  history?: MessageHistory;
  jumpLabel?: string;
  older?: HistoryEdge;
  newer?: HistoryEdge;
  itemsLabel?: "messages" | "replies";
  previousDate?: Message["createdAt"];
  olderPage?: boolean;
  sending?: boolean;
  canPost?: boolean;
  readOnly?: boolean;
  canMoveThreads?: boolean;
  firstUnreadMessageId?: string | null;
  unreadReplies?: ReadonlyMap<string, number>;
  positionReady?: boolean;
  openingPosition?: ConversationOpeningPosition;
  onLatestVisibleChange?: (visible: boolean) => void;
}) {
  const older = olderProp ?? history?.older;
  const newer = newerProp ?? history?.newer;
  const olderPage = olderPageProp ?? history?.hasPrevious ?? false;
  const sending = sendingProp ?? history?.sending ?? false;
  const jumpFooter =
    footer ??
    (history?.hasPrevious ? (
      <span className="pointer-events-auto rounded-md shadow-floating">
        <Button type="button" size="sm" variant="outline" onClick={history.onLatest}>
          <ArrowDown aria-hidden="true" />
          {jumpLabel}
        </Button>
      </span>
    ) : null);

  const context = useMessageContexts({
    conversationId,
    messageIds: messageContextIds(messages),
    keepPrevious: true,
  });
  const pendingAgentReply = usePendingAgentReply();
  const lastId = messages.at(-1)?.id;
  const container = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const measuredSize = useRef({ scrollHeight: 0, clientHeight: 0, clientWidth: 0 });
  const readingAnchor = useRef<ReadingAnchor | null>(null);
  const positioned = useRef(false);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [unreadAbove, setUnreadAbove] = useState(false);
  const showedOlderPage = useRef(olderPage);
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(() => new Set());
  // A unique restoration ID keeps the router from copying another list's scroll offset.
  const [scrollRestorationId] = useState(() => `message-list-${crypto.randomUUID()}`);

  const measure = () => {
    const node = container.current;
    if (!node) return;
    measuredSize.current = {
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      clientWidth: node.clientWidth,
    };
    const below = node.scrollHeight - node.scrollTop - node.clientHeight;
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
    readingAnchor.current = follow.current
      ? null
      : readAnchor(
          node.getBoundingClientRect(),
          () => messageArticles(node),
          readingAnchor.current,
          (row) => node.contains(row),
        );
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
    else if (readingAnchor.current && node.contains(readingAnchor.current.node))
      node.scrollTop +=
        readingAnchor.current.node.getBoundingClientRect().top -
        node.getBoundingClientRect().top -
        readingAnchor.current.top;
  };

  const onScroll = () => {
    const node = container.current;
    if (!node) return;
    const previous = measuredSize.current;
    if (
      previous.scrollHeight !== node.scrollHeight ||
      previous.clientHeight !== node.clientHeight ||
      previous.clientWidth !== node.clientWidth
    )
      restorePosition();
    measure();
  };

  const position = useEffectEvent((newestId: string | undefined) => {
    const node = container.current;
    if (!node) return;
    if (!positioned.current) {
      positioned.current = true;
      const divider =
        openingPosition === "unread"
          ? node.querySelector<HTMLElement>("[data-unread-divider]")
          : null;
      const lastRow = messageArticles(node).at(-1);
      if (divider)
        node.scrollTop += divider.getBoundingClientRect().top - node.getBoundingClientRect().top;
      else if (olderPage && lastRow)
        node.scrollTop +=
          lastRow.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom;
      else node.scrollTop = node.scrollHeight;
    } else {
      restorePosition();
      const liveUpdate = !!newestId && !olderPage && !showedOlderPage.current;
      if (!follow.current && liveUpdate) setUnseen(true);
    }
    measure();
  });

  useLayoutEffect(() => {
    if (positionReady) position(lastId);
  }, [lastId, positionReady]);
  useLayoutEffect(() => {
    showedOlderPage.current = olderPage;
  });
  const checkEdges = useEffectEvent(() => {
    if (positioned.current) onScroll();
  });
  useLayoutEffect(() => {
    if (older?.status === "more" || newer?.status === "more") checkEdges();
  }, [older?.status, newer?.status]);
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
  const groupedRows = useMemo(() => messageRows(messages), [messages]);
  const pinned = (message: Message) =>
    message.hasLiveReplies ||
    message.id === linkedMessageId ||
    message.id === activeThreadId ||
    message.id === firstUnreadMessageId;
  const settled = (message: Message) =>
    !!message.settledAt && message.id !== linkedMessageId && message.id !== activeThreadId;
  const rowStates = useMessageRows(messages, conversationId, positionReady && !olderPage);

  const toggleRun = (id: string, open: boolean) =>
    setOpenRuns((current) => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const item = ({ message, grouped }: { message: Message; grouped: boolean }) => (
    <MessageListRow
      key={message.id}
      message={message}
      grouped={grouped && !pendingAgentReply(rowStates.get(message.id)?.previousId ?? "")}
      arriving={rowStates.get(message.id)?.arriving ?? false}
      activeThread={message.id === activeThreadId}
      highlighted={message.id === highlightedMessageId}
      onThread={onThread}
      unreadReplies={unreadReplies?.get(message.id)}
      canPost={canPost}
      readOnly={readOnly}
      canMoveThread={canMoveThreads}
      context={context.byId.get(message.id)}
      contextLoading={
        context.isPending || (context.isPlaceholderData && !context.byId.has(message.id))
      }
      contextError={context.error}
      onContextRetry={context.refetch}
    />
  );

  return (
    <QuickReactionProvider>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={container}
          role="log"
          aria-label="Messages"
          data-scroll-restoration-id={scrollRestorationId}
          className="isolate min-h-0 flex-1 overflow-y-auto pt-4 pb-3"
          onScroll={onScroll}
        >
          <div ref={content}>
            {header}
            {older && <HistoryEdgeContent edge={older} label={`older ${itemsLabel}`} />}
            {timelineRows(groupedRows, pinned, settled).map((entry, index) => {
              const first = entry.kind === "message" ? entry.message : entry.rows[0]!.message;
              const dayLabel =
                entry.newDay &&
                !(index === 0 && previousDate && isSameDay(previousDate, first.createdAt)) &&
                formatDayLabel(first.createdAt);
              return (
                <Fragment key={entry.kind === "message" ? entry.message.id : `run:${entry.id}`}>
                  {dayLabel && <MessageDivider label={dayLabel} ariaLabel={dayLabel} />}
                  {first.id === firstUnreadMessageId && (
                    <MessageDivider label="New" ariaLabel="New messages" accent unread />
                  )}
                  {entry.kind === "message" ? (
                    item(entry)
                  ) : (
                    <MessageRun
                      run={entry}
                      unreadReplies={unreadReplies}
                      open={openRuns.has(entry.id)}
                      onOpenChange={(open) => toggleRun(entry.id, open)}
                    >
                      {entry.rows.map(item)}
                    </MessageRun>
                  )}
                </Fragment>
              );
            })}
            {newer && <HistoryEdgeContent edge={newer} label={`newer ${itemsLabel}`} />}
          </div>
        </div>
        {(jumpFooter || (showLatest && unseen)) && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            {jumpFooter}
            {showLatest && unseen && (
              <span className="pointer-events-auto rounded-md shadow-floating">
                <Button type="button" variant="outline" size="sm" onClick={scrollToLatest}>
                  <ArrowDown aria-hidden="true" /> New messages
                </Button>
              </span>
            )}
          </div>
        )}
        {((showLatest && !unseen) || showUnread) && (
          <span className="absolute right-4 bottom-3 rounded-md shadow-floating">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={showUnread ? scrollToUnread : scrollToLatest}
            >
              {showUnread ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
              {showUnread ? "Jump to first unread" : "Jump to latest"}
            </Button>
          </span>
        )}
      </div>
    </QuickReactionProvider>
  );
}

function MessageDivider({
  label,
  ariaLabel,
  accent = false,
  unread = false,
}: {
  label: string;
  ariaLabel: string;
  accent?: boolean;
  unread?: boolean;
}) {
  const line = accent ? "h-px flex-1 bg-primary" : "h-px flex-1 bg-border";
  return (
    <div
      role="separator"
      aria-label={ariaLabel}
      data-unread-divider={unread ? "" : undefined}
      className="flex items-center gap-3 px-4 pt-3 pb-1"
    >
      <span aria-hidden="true" className={line} />
      <span
        aria-hidden="true"
        className={
          accent ? "text-xs font-medium text-primary" : "text-xs font-medium text-muted-foreground"
        }
      >
        {label}
      </span>
      <span aria-hidden="true" className={line} />
    </div>
  );
}
