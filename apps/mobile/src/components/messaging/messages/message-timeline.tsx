import {
  listNames,
  runTitle,
  settledByNames,
  timelineRows,
  toggledRuns,
  type TimelineEntry,
} from "@substrate/contracts/messaging/timeline";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { ActivityIndicator, FlatList, View, type ViewToken } from "react-native";

import { interactiveDismissProps, KeyboardDismissArea } from "../shared/keyboard";
import { MessageItem, type MessageNavigation, type SettleThread } from "./message-item";
import { DayDivider, UnreadDivider } from "./message-row";
import { MessageRun } from "./message-run";
import { usePendingAgentReply } from "@/components/agent-work/conversation";
import { useEnterMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { PresenceDot } from "@/components/ui/presence-dot";
import { Text } from "@/components/ui/text";
import { useSettleThread } from "@/features/messaging/queries/messages/use-message-mutations";
import {
  useMessageContexts,
  useMessageHistory,
} from "@/features/messaging/queries/messages/use-messages";
import { useVisibleRead } from "@/features/messaging/queries/read/use-read-state";
import type { Message } from "@/features/messaging/types";
import { usePresence } from "@/features/presence/use-presence";
import { errorText } from "@/features/records/format";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { ArrowDown, ArrowUp } from "lucide-react-native";
import Animated from "react-native-reanimated";

type Item = {
  key: string;
  entry: TimelineEntry<Message>;
  dayDivider: boolean;
  unreadDivider: boolean;
};

/** How far from the latest message, in points, the reader counts as away from it. */
const awayOffset = 240;
/** A first page that is still loading shows its skeleton only after this, so a fast read never flashes one. */
const skeletonDelayMs = 200;

function useDelayed(active: boolean, ms: number) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setShown(true), ms);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [active, ms]);
  return active && shown;
}

function idsOf(entry: TimelineEntry<Message>) {
  return entry.kind === "message" ? [entry.message.id] : entry.rows.map((row) => row.message.id);
}

export function MessageTimeline({
  organizationId,
  conversationId,
  threadId,
  aroundMessageId,
  canPost,
  canMoveThreads = false,
  navigation,
  header,
  emptyTitle,
  emptyDescription,
  firstUnreadMessageId,
  unreadReplies,
  openingPosition = "unread",
  positionReady = true,
  below,
  onVisibleMessages,
  onJumpToLatest,
  showMessageRef,
}: {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  aroundMessageId?: string;
  canPost: boolean;
  canMoveThreads?: boolean;
  navigation: MessageNavigation;
  header?: ReactElement;
  emptyTitle: string;
  emptyDescription?: string;
  /** The first message the person had not read when the conversation opened. */
  firstUnreadMessageId?: string | null;
  unreadReplies?: ReadonlyMap<string, number>;
  /** The person's choice: open at the first unread message, or at the latest. */
  openingPosition?: "unread" | "latest";
  /** Whether the opening position is known, so the list places itself once. */
  positionReady?: boolean;
  /** Shown under a message, such as the agent work placed there. */
  below?: (message: Message) => ReactNode;
  /** The messages on screen, for views that follow what the person sees. */
  onVisibleMessages?: (messageIds: readonly string[]) => void;
  onJumpToLatest?: () => void;
  /** Set to a function that scrolls the list to a loaded message. */
  showMessageRef?: RefObject<((messageId: string) => void) | null>;
}) {
  const { query, pages, messages } = useMessageHistory(
    organizationId,
    conversationId,
    threadId,
    aroundMessageId,
  );
  const contexts = useMessageContexts(organizationId, conversationId, pages);
  const presence = usePresence(
    messages.map((message) =>
      message.authorType === "human" ? message.authorActorEntityId : null,
    ),
  );
  const anchored = !!aroundMessageId;
  const list = useRef<FlatList<Item>>(null);
  const [cachedAtMount] = useState(() => !!query.data);
  const fade = useEnterMotion("fade");
  const settleThread = useSettleThread(organizationId);
  const pendingAgentReply = usePendingAgentReply();
  const previous = new Map(
    messages.slice(1).map((message, index) => [message.id, messages[index]!.id]),
  );
  const settle: SettleThread = {
    pending: settleThread.isPending,
    toggle: (message) => {
      const feedback = captureToast();
      settleThread.mutate(
        { messageId: message.id, settled: !message.settledAt },
        {
          onError: (error) =>
            feedback.error(
              errorText(
                error,
                message.settledAt
                  ? "The thread couldn’t be reopened. Try again."
                  : "The thread couldn’t be settled. Try again.",
              ),
            ),
        },
      );
    },
  };

  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(() => new Set());
  // A deleted message stays out of a collapsed run when it is something to reach: it has thread
  // replies, a link targets it, or the unread divider sits on it. A linked settled message stays
  // open, so the link lands on its text.
  const entries = timelineRows(
    messages,
    (message) =>
      message.replyCount > 0 ||
      message.id === aroundMessageId ||
      message.id === firstUnreadMessageId,
    (message) => !!message.settledAt && message.id !== aroundMessageId,
  );
  const items: Item[] = entries
    .map((entry): Item => {
      const first = entry.kind === "message" ? entry.message : entry.rows[0]!.message;
      return {
        key: entry.kind === "message" ? entry.message.id : `run:${entry.id}`,
        entry,
        dayDivider: entry.newDay,
        unreadDivider: !!firstUnreadMessageId && first.id === firstUnreadMessageId,
      };
    })
    .reverse();

  // What the person sees: the visible messages, and whether the newest one is among them.
  const [newestVisible, setNewestVisible] = useState(false);
  const [away, setAway] = useState(false);
  // The newest message when the reader scrolled away; a newer one shows "New messages".
  const [awayFrom, setAwayFrom] = useState<string>();
  const [unreadAbove, setUnreadAbove] = useState(false);
  const report = useRef(onVisibleMessages);
  const dividerIndex = useRef(-1);
  const divider = items.findIndex((item) => item.unreadDivider);
  useLayoutEffect(() => {
    report.current = onVisibleMessages;
    dividerIndex.current = divider;
    if (!showMessageRef) return;
    showMessageRef.current = (messageId) => {
      const index = items.findIndex((item) => idsOf(item.entry).includes(messageId));
      if (index >= 0) list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    };
  });
  // FlatList requires the same viewability handler for its whole life.
  const [viewability] = useState(() => ({
    viewabilityConfig: { itemVisiblePercentThreshold: 30, minimumViewTime: 100 },
    onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<Item>[] }) => {
      report.current?.(viewableItems.flatMap((token) => idsOf(token.item.entry)));
      setNewestVisible(viewableItems.some((token) => token.index === 0));
      setUnreadAbove(
        !!viewableItems.length &&
          !viewableItems.some((token) => token.item.unreadDivider) &&
          (viewableItems.at(-1)?.index ?? 0) < dividerIndex.current,
      );
    },
  }));

  const settled = !query.isPending && !query.isPlaceholderData && !query.error;
  // An empty thread reads its root; a timeline reads its newest message once it is on screen.
  const newest = messages.at(-1)?.id ?? threadId;
  useVisibleRead(
    organizationId,
    conversationId,
    threadId,
    !anchored && settled && (newestVisible || !messages.length) ? newest : undefined,
  );

  // New messages while the reader is away from the latest show a button instead of moving.
  const latestId = messages.at(-1)?.id;
  const unseen = away && awayFrom !== latestId;

  // Place the list once: at the linked message, or at the first unread message.
  const placed = useRef(false);
  const target =
    aroundMessageId ??
    (openingPosition === "unread" && firstUnreadMessageId ? firstUnreadMessageId : undefined);
  const targetIndex = target ? items.findIndex((item) => idsOf(item.entry).includes(target)) : -1;
  // Linked work loads after the first placement and makes rows taller, which pushes the target
  // up in the inverted list; it is placed once more then, unless the person has scrolled.
  const replaced = useRef(false);
  const dragged = useRef(false);
  useEffect(() => {
    const place = () =>
      requestAnimationFrame(() =>
        list.current?.scrollToIndex({
          index: targetIndex,
          viewPosition: target === aroundMessageId ? 0.5 : 1,
          animated: false,
        }),
      );
    if (!placed.current) {
      if (!positionReady || !query.data) return;
      placed.current = true;
      replaced.current = !contexts.loading;
      // The unread divider sits above its message, so the divider opens at the top of the screen.
      if (targetIndex > 0) place();
      return;
    }
    if (replaced.current || contexts.loading) return;
    replaced.current = true;
    if (targetIndex > 0 && !dragged.current) place();
  }, [positionReady, query.data, targetIndex, target, aroundMessageId, contexts.loading]);

  const skeleton = useDelayed(query.isPending, skeletonDelayMs);
  if (query.isPending)
    return (
      <View className="flex-1">
        {skeleton ? (
          <LoadingRows label={threadId ? "Loading replies" : "Loading messages"} />
        ) : null}
      </View>
    );
  if (query.error && !messages.length && !header)
    return (
      <ErrorState
        error={query.error}
        noun={threadId ? "replies" : "messages"}
        onRetry={() => void query.refetch()}
      />
    );

  // Agent work under a message sits between it and the next one, so the next one shows its author.
  const renderMessage = (message: Message, grouped: boolean) => (
    <MessageItem
      organizationId={organizationId}
      conversationId={conversationId}
      message={message}
      context={contexts.byMessage.get(message.id)}
      contextLoading={contexts.loading}
      contextError={contexts.error}
      grouped={grouped && !pendingAgentReply(previous.get(message.id) ?? "")}
      highlighted={message.id === aroundMessageId}
      canPost={canPost}
      canMoveThread={canMoveThreads}
      unreadReplies={unreadReplies?.get(message.id)}
      presence={
        message.authorType === "human" && message.authorActorEntityId ? (
          <PresenceDot state={presence[message.authorActorEntityId] ?? "unknown"} />
        ) : undefined
      }
      settle={settle}
      navigation={navigation}
      below={below?.(message)}
    />
  );
  const toggleRun = (id: string, open: boolean) =>
    setOpenRuns((current) => toggledRuns(current, id, open));

  const scrollToLatest = () => {
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };
  const showUnread = !away && openingPosition === "latest" && unreadAbove;

  return (
    <View style={{ flex: 1 }}>
      <Animated.View style={{ flex: 1 }} entering={cachedAtMount ? undefined : fade}>
        <KeyboardDismissArea>
          <FlatList
            ref={list}
            inverted
            data={items}
            keyExtractor={(item) => item.key}
            {...interactiveDismissProps}
            contentContainerClassName="pb-2"
            initialNumToRender={Math.max(10, targetIndex + 4)}
            maxToRenderPerBatch={8}
            windowSize={11}
            viewabilityConfig={viewability.viewabilityConfig}
            onViewableItemsChanged={viewability.onViewableItemsChanged}
            onScroll={({ nativeEvent }) => {
              const next = nativeEvent.contentOffset.y > awayOffset;
              if (next === away) return;
              setAway(next);
              if (next) setAwayFrom(latestId);
            }}
            scrollEventThrottle={64}
            onScrollBeginDrag={() => {
              dragged.current = true;
            }}
            onEndReached={() =>
              query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()
            }
            onEndReachedThreshold={1.5}
            onScrollToIndexFailed={({ index, averageItemLength }) =>
              list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
            }
            renderItem={({ item }) => {
              const { entry } = item;
              const first = entry.kind === "message" ? entry.message : entry.rows[0]!.message;
              return (
                <View>
                  {item.dayDivider ? <DayDivider date={first.createdAt} /> : null}
                  {item.unreadDivider ? <UnreadDivider /> : null}
                  {entry.kind === "message" ? renderMessage(entry.message, entry.grouped) : null}
                  {entry.kind === "message" ? null : (
                    <MessageRun
                      title={runTitle(entry)}
                      description={
                        entry.kind === "settled-run"
                          ? `Settled by ${settledByNames(entry.rows)}`
                          : `Deleted by ${listNames(entry.authors.map((author) => author.authorName))}`
                      }
                      createdAt={first.createdAt}
                      authors={entry.authors}
                      unread={entry.rows.reduce(
                        (total, { message }) => total + (unreadReplies?.get(message.id) ?? 0),
                        0,
                      )}
                      open={openRuns.has(entry.id)}
                      onOpenChange={(open) => toggleRun(entry.id, open)}
                    >
                      {entry.rows.map((row) => (
                        <View key={row.message.id}>{renderMessage(row.message, row.grouped)}</View>
                      ))}
                    </MessageRun>
                  )}
                </View>
              );
            }}
            ListFooterComponent={
              <View>
                {query.isFetchingNextPage ? (
                  <View className="items-center py-3" accessibilityLabel="Loading older messages">
                    <ActivityIndicator />
                  </View>
                ) : null}
                {query.isFetchNextPageError ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-center"
                    onPress={() => void query.fetchNextPage()}
                  >
                    <Text>Load older messages</Text>
                  </Button>
                ) : null}
                {header}
                {!query.hasNextPage && !messages.length && !header ? (
                  <EmptyState title={emptyTitle} description={emptyDescription} />
                ) : null}
              </View>
            }
            ListHeaderComponent={
              query.error ? (
                <ErrorState
                  compact
                  error={query.error}
                  noun="new messages"
                  onRetry={() => void query.refetch()}
                />
              ) : null
            }
          />
        </KeyboardDismissArea>
      </Animated.View>
      {anchored && onJumpToLatest ? (
        <FloatingAction icon={ArrowDown} label="Jump to latest" onPress={onJumpToLatest} />
      ) : null}
      {!anchored && away ? (
        <FloatingAction
          icon={ArrowDown}
          label={unseen ? "New messages" : "Jump to latest"}
          centered={unseen}
          onPress={scrollToLatest}
        />
      ) : null}
      {!anchored && showUnread && targetIndex > 0 ? (
        <FloatingAction
          icon={ArrowUp}
          label="Jump to first unread"
          onPress={() =>
            list.current?.scrollToIndex({ index: targetIndex, viewPosition: 1, animated: true })
          }
        />
      ) : null}
    </View>
  );
}

function FloatingAction({
  icon,
  label,
  centered = false,
  onPress,
}: {
  icon: typeof ArrowDown;
  label: string;
  centered?: boolean;
  onPress: () => void;
}) {
  const entering = useEnterMotion("rise");
  return (
    <Animated.View
      entering={entering}
      style={{
        position: "absolute",
        bottom: 12,
        ...(centered ? { alignSelf: "center" } : { right: 16 }),
      }}
    >
      <Button variant="outline" size="sm" className="shadow-sm" onPress={onPress}>
        <Icon as={icon} className="size-4 text-foreground" />
        <Text>{label}</Text>
      </Button>
    </Animated.View>
  );
}
