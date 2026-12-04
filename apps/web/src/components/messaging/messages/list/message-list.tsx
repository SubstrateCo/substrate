import { useQuery } from "@tanstack/react-query";

import { Fragment, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { MessageItem } from "../item/message-item";
import type { Message } from "@/api/messaging/requests";
import { usePendingAgentReply } from "@/components/agent-work/conversation/agent-work-context";
import { messageRows } from "@/components/messaging/messages/list/message-grouping";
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
  firstUnreadMessageId,
  unreadReplies,
  positionReady = true,
  openingPosition = "unread",
  onLatestVisibleChange,
}: {
  messages: Message[];
  conversationId: string;
  onThread?: (id: string) => void;
  header?: ReactNode;
  footer?: ReactNode;
  previousDate?: Message["createdAt"];
  olderPage?: boolean;
  sending?: boolean;
  canPost?: boolean;
  firstUnreadMessageId?: string | null;
  unreadReplies?: ReadonlyMap<string, number>;
  positionReady?: boolean;
  openingPosition?: "unread" | "latest";
  onLatestVisibleChange?: (visible: boolean) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const context = useQuery(
    messagePageOptions(
      organizationId,
      conversationId,
      messages.map((message) => message.id),
    ),
  );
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
  const measure = () => {
    const node = container.current;
    if (!node) return;
    measuredSize.current = {
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      clientWidth: node.clientWidth,
    };
    follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100;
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
      node.scrollTop = divider
        ? node.scrollTop + divider.getBoundingClientRect().top - node.getBoundingClientRect().top
        : node.scrollHeight;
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
          {messageRows(messages).map(({ message, newDay, grouped }, index) => (
            <Fragment key={message.id}>
              {newDay &&
                !(index === 0 && previousDate && isSameDay(previousDate, message.createdAt)) && (
                  <div
                    role="separator"
                    aria-label={formatDayLabel(message.createdAt)}
                    className="flex items-center gap-3 px-4 pt-3 pb-1"
                  >
                    <span aria-hidden="true" className="h-px flex-1 bg-border" />
                    <span aria-hidden="true" className="text-xs font-medium text-muted-foreground">
                      {formatDayLabel(message.createdAt)}
                    </span>
                    <span aria-hidden="true" className="h-px flex-1 bg-border" />
                  </div>
                )}
              {message.id === firstUnreadMessageId && (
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
              <MessageItem
                message={message}
                authorPresence={
                  message.authorType === "human"
                    ? (presence[message.authorActorEntityId] ?? "unknown")
                    : undefined
                }
                grouped={grouped && !pendingAgentReply(messages[index - 1]?.id ?? "")}
                onThread={onThread}
                unreadReplies={unreadReplies?.get(message.id)}
                canPost={canPost}
                context={{
                  data: contextById.get(message.id),
                  loading: context.isPending,
                  error: context.error,
                  onRetry: () => context.refetch(),
                }}
              />
            </Fragment>
          ))}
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

function readAnchor(node: HTMLElement, previous: { node: HTMLElement; top: number } | null) {
  const viewport = node.getBoundingClientRect();
  if (previous && node.contains(previous.node)) {
    const bounds = previous.node.getBoundingClientRect();
    const top = bounds.top - viewport.top;
    if (top >= 0 && bounds.top < viewport.bottom && Math.abs(top - previous.top) < 0.5)
      return { node: previous.node, top };
  }
  let clipped: { node: HTMLElement; top: number } | null = null;
  for (const row of node.querySelectorAll<HTMLElement>("article")) {
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= viewport.bottom) break;
    if (bounds.top >= viewport.top) return { node: row, top: bounds.top - viewport.top };
    if (bounds.bottom > viewport.top) clipped = { node: row, top: bounds.top - viewport.top };
  }
  return clipped;
}
