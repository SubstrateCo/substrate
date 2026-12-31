import {
  Fragment,
  memo,
  useCallback,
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
import {
  measuredMode,
  scrollAction,
  type ScrollEvent,
  type ScrollMode,
  type ScrollSnapshot,
} from "./scroll-machine";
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
    <div
      aria-hidden="true"
      data-history-placeholder=""
      className={edge.status === "more" ? "**:animate-none!" : undefined}
    >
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

function useMessageScroll({
  lastId,
  history,
  olderPage,
  positionReady,
  openingPosition,
  onLatestVisibleChange,
}: {
  lastId?: string;
  history?: MessageHistory;
  olderPage: boolean;
  positionReady: boolean;
  openingPosition: ConversationOpeningPosition;
  onLatestVisibleChange?: (visible: boolean) => void;
}) {
  const older = history?.older;
  const newer = history?.newer;
  const sending = history?.sending ?? false;
  const container = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scroll = useRef<ScrollSnapshot>({
    mode: "opening",
    top: 0,
    bottom: 0,
    height: 0,
    width: 0,
    olderPage,
  });
  const readingAnchor = useRef<ReadingAnchor | null>(null);
  const [mode, setMode] = useState<ScrollMode>("opening");
  const [unreadAbove, setUnreadAbove] = useState(false);
  // A unique restoration ID keeps the router from copying another list's scroll offset.
  const [scrollRestorationId] = useState(() => `message-list-${crypto.randomUUID()}`);

  const measure = () => {
    const node = container.current;
    if (!node) return;
    const bottom = node.scrollHeight - node.clientHeight;
    const below = bottom - node.scrollTop;
    const next = measuredMode(scroll.current, below, olderPage, lastId);
    scroll.current = {
      mode: next,
      top: node.scrollTop,
      bottom,
      height: node.clientHeight,
      width: node.clientWidth,
      olderPage,
      lastId,
    };
    const reach = node.clientHeight * loadReach;
    if (older?.status === "more" && node.scrollTop < reach) older.onLoad();
    if (newer?.status === "more" && below < reach) newer.onLoad();
    const divider = node.querySelector<HTMLElement>("[data-unread-divider]");
    setUnreadAbove(
      !!divider && divider.getBoundingClientRect().bottom < node.getBoundingClientRect().top,
    );
    readingAnchor.current =
      next === "following"
        ? null
        : readAnchor(
            node.getBoundingClientRect(),
            () => messageArticles(node),
            readingAnchor.current,
            (row) => node.contains(row),
          );
    setMode(next);
    onLatestVisibleChange?.(next === "following");
  };

  const scrollToLatest = () => {
    if (container.current) container.current.scrollTop = container.current.scrollHeight;
    measure();
  };
  const scrollToUnread = () => {
    const node = container.current;
    const divider = node?.querySelector<HTMLElement>("[data-unread-divider]");
    if (!node || !divider) return;
    node.scrollTop += divider.getBoundingClientRect().top - node.getBoundingClientRect().top;
    measure();
    return true;
  };
  const restorePosition = (event: ScrollEvent) => {
    const node = container.current;
    if (!node || scroll.current.mode === "opening") return;
    const action = scrollAction(scroll.current, node, event);
    if (action === "latest") return scrollToLatest();
    if (action === "anchor" && readingAnchor.current && node.contains(readingAnchor.current.node))
      node.scrollTop +=
        readingAnchor.current.node.getBoundingClientRect().top -
        node.getBoundingClientRect().top -
        readingAnchor.current.top;
    measure();
  };

  const position = useEffectEvent((tail: string | undefined, historyPage: boolean) => {
    const node = container.current;
    if (!node) return;
    if (scroll.current.mode === "opening") {
      if (openingPosition === "unread" && scrollToUnread()) return;
      const lastRow = historyPage && tail ? messageArticles(node).at(-1) : undefined;
      if (lastRow)
        node.scrollTop +=
          lastRow.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom;
      else node.scrollTop = node.scrollHeight;
      measure();
    } else restorePosition("layout");
  });

  useLayoutEffect(() => {
    if (positionReady) position(lastId, olderPage);
  }, [lastId, positionReady, olderPage]);
  const checkEdges = useEffectEvent(() => restorePosition("scroll"));
  useLayoutEffect(() => {
    if (older?.status === "more" || newer?.status === "more") checkEdges();
  }, [older?.status, newer?.status]);
  const followLatest = useEffectEvent(scrollToLatest);
  useLayoutEffect(() => {
    if (sending) followLatest();
  }, [sending]);
  const resize = useEffectEvent(() => restorePosition("layout"));
  useLayoutEffect(() => {
    const node = container.current;
    const body = content.current;
    if (!node || !body) return;
    const observer = new ResizeObserver(() => resize());
    observer.observe(body);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const jump = olderPage ? undefined : jumpTarget(mode, openingPosition, unreadAbove);
  return {
    container,
    content,
    scrollRestorationId,
    onScroll: () => restorePosition("scroll"),
    buttons: { jump, scrollToLatest, scrollToUnread },
  };
}

function jumpTarget(mode: ScrollMode, opening: ConversationOpeningPosition, unreadAbove: boolean) {
  if (mode === "unseen") return "new";
  if (mode === "reading") return "latest";
  if (mode === "following" && opening === "latest" && unreadAbove) return "unread";
}

export function MessageList({
  messages,
  conversationId,
  onThread,
  activeThreadId,
  linkedMessageId,
  highlightedMessageId,
  header,
  previousDate,
  history,
  jumpLabel = "Back to latest",
  olderPage: olderPageProp,
  canPost = true,
  readOnly = false,
  canMoveThreads = false,
  firstUnreadMessageId,
  unreadReplies,
  positionReady = true,
  openingPosition = "unread",
  onLatestVisibleChange,
  itemsLabel = "messages",
}: {
  messages: Message[];
  conversationId: string;
  onThread?: (id: string) => void;
  activeThreadId?: string;
  linkedMessageId?: string;
  highlightedMessageId?: string;
  header?: ReactNode;
  history?: MessageHistory;
  jumpLabel?: string;
  itemsLabel?: "messages" | "replies";
  previousDate?: Message["createdAt"];
  olderPage?: boolean;
  canPost?: boolean;
  readOnly?: boolean;
  canMoveThreads?: boolean;
  firstUnreadMessageId?: string | null;
  unreadReplies?: ReadonlyMap<string, number>;
  positionReady?: boolean;
  openingPosition?: ConversationOpeningPosition;
  onLatestVisibleChange?: (visible: boolean) => void;
}) {
  const olderPage = olderPageProp ?? history?.hasPrevious ?? false;
  const context = useMessageContexts({
    conversationId,
    messageIds: messageContextIds(messages),
    keepPrevious: true,
  });
  const pendingAgentReply = usePendingAgentReply();
  const { container, content, scrollRestorationId, onScroll, buttons } = useMessageScroll({
    lastId: messages.at(-1)?.id,
    history,
    olderPage,
    positionReady,
    openingPosition,
    onLatestVisibleChange,
  });
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(() => new Set());
  const groupedRows = useMemo(() => messageRows(messages), [messages]);
  const timeline = useMemo(() => {
    const selected = (id: string) => id === linkedMessageId || id === activeThreadId;
    const pinned = (message: Message) =>
      message.hasLiveReplies || selected(message.id) || message.id === firstUnreadMessageId;
    const settled = (message: Message) => !!message.settledAt && !selected(message.id);
    return timelineRows(groupedRows, pinned, settled);
  }, [groupedRows, linkedMessageId, activeThreadId, firstUnreadMessageId]);
  const rowStates = useMessageRows(messages, conversationId, positionReady && !olderPage);

  const toggleRun = useCallback(
    (id: string, open: boolean) =>
      setOpenRuns((current) => {
        const next = new Set(current);
        if (open) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );

  const item = ({ message, grouped }: { message: Message; grouped: boolean }) => {
    const state = rowStates.get(message.id)!;
    return (
      <MessageListRow
        key={message.id}
        message={message}
        grouped={grouped && !pendingAgentReply(state.previousId ?? "")}
        arriving={state.arriving}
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
  };

  return (
    <QuickReactionProvider>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          ref={container}
          role="log"
          aria-label="Messages"
          data-scroll-restoration-id={scrollRestorationId}
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Browser anchoring would compete with the list's reading anchor.
          className="isolate min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pt-4 pb-3 [overflow-anchor:none]"
          onScroll={onScroll}
        >
          <div ref={content}>
            {header}
            {history && <HistoryEdgeContent edge={history.older} label={`older ${itemsLabel}`} />}
            {timeline.map((entry, index) => {
              const first = entry.kind === "message" ? entry.message : entry.rows[0]!.message;
              const dayLabel =
                entry.newDay &&
                !(index === 0 && previousDate && isSameDay(previousDate, first.createdAt)) &&
                formatDayLabel(first.createdAt);
              return (
                <Fragment key={entry.kind === "message" ? entry.message.id : `run:${entry.id}`}>
                  {dayLabel && first.id !== firstUnreadMessageId && (
                    <MessageDivider label={dayLabel} ariaLabel={dayLabel} />
                  )}
                  {first.id === firstUnreadMessageId && (
                    <MessageDivider label="New" ariaLabel="New messages" unread />
                  )}
                  {entry.kind === "message" ? (
                    item(entry)
                  ) : (
                    <MessageRun
                      run={entry}
                      unreadReplies={unreadReplies}
                      open={openRuns.has(entry.id)}
                      onToggle={toggleRun}
                    >
                      {entry.rows.map(item)}
                    </MessageRun>
                  )}
                </Fragment>
              );
            })}
            {history && <HistoryEdgeContent edge={history.newer} label={`newer ${itemsLabel}`} />}
          </div>
        </div>
        <ScrollButtons
          {...buttons}
          onLatest={history?.hasPrevious ? history.onLatest : undefined}
          jumpLabel={jumpLabel}
        />
      </div>
    </QuickReactionProvider>
  );
}

function ScrollButtons({
  jump,
  scrollToLatest,
  scrollToUnread,
  onLatest,
  jumpLabel,
}: ReturnType<typeof useMessageScroll>["buttons"] & { onLatest?: () => void; jumpLabel: string }) {
  const unread = jump === "unread";
  return (
    <>
      {(onLatest || jump === "new") && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          {onLatest && <JumpButton onClick={onLatest} label={jumpLabel} />}
          {jump === "new" && <JumpButton onClick={scrollToLatest} label="New messages" />}
        </div>
      )}
      {(jump === "latest" || unread) && (
        <span className="absolute right-4 bottom-3 rounded-md shadow-floating">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={unread ? scrollToUnread : scrollToLatest}
          >
            {unread ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
            {unread ? "Jump to first unread" : "Jump to latest"}
          </Button>
        </span>
      )}
    </>
  );
}

function JumpButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <span className="pointer-events-auto rounded-md shadow-floating">
      <Button type="button" size="sm" variant="outline" onClick={onClick}>
        <ArrowDown aria-hidden="true" />
        {label}
      </Button>
    </span>
  );
}

function MessageDivider({
  label,
  ariaLabel,
  unread = false,
}: {
  label: string;
  ariaLabel: string;
  unread?: boolean;
}) {
  const line = unread ? "h-px flex-1 bg-primary" : "h-px flex-1 bg-border";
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
          unread ? "text-xs font-medium text-primary" : "text-xs font-medium text-muted-foreground"
        }
      >
        {label}
      </span>
      <span aria-hidden="true" className={line} />
    </div>
  );
}
