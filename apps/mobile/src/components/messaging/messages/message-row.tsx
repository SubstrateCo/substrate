import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { AgentFace } from "../shared/agent-face";
import { PersonAvatar } from "../shared/person-avatar";
import { MessagePressable, useScreenReaderEnabled } from "@/components/gestures/message-pressable";
import { useArrivedLive, useEnterMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/count-badge";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { countLabel, dayLabel, messageTime } from "@/features/messaging/format";
import type { Message } from "@/features/messaging/types";
import { cn } from "@/lib/utils";
import { Ellipsis, MessageSquare } from "lucide-react-native";
import Animated from "react-native-reanimated";

export function DayDivider({ date }: { date: string | Date }) {
  return (
    <View
      className="flex-row items-center gap-3 px-4 pb-1 pt-3"
      accessibilityRole="header"
      accessibilityLabel={dayLabel(date)}
    >
      <View className="h-px flex-1 bg-border" />
      <Text className="text-xs font-medium text-muted-foreground">{dayLabel(date)}</Text>
      <View className="h-px flex-1 bg-border" />
    </View>
  );
}

/** Marks the first message the person had not read when they opened the conversation. */
export function UnreadDivider() {
  return (
    <View
      className="flex-row items-center gap-3 px-4 pb-1 pt-3"
      accessibilityLabel="New messages"
      testID="unread-divider"
    >
      <View className="h-px flex-1 bg-primary" />
      <Text className="text-xs font-medium text-primary">New</Text>
      <View className="h-px flex-1 bg-primary" />
    </View>
  );
}

export function MessageAvatar({
  message,
  presence,
}: {
  message: Pick<Message, "authorType" | "authorName" | "authorAvatar" | "authorImage">;
  presence?: ReactNode;
}) {
  return (
    <View>
      {message.authorType === "agent" ? (
        <AgentFace name={message.authorName} code={message.authorAvatar} />
      ) : (
        <PersonAvatar name={message.authorName} image={message.authorImage} />
      )}
      {presence}
    </View>
  );
}

export function MessageRow({
  message,
  grouped,
  highlighted,
  unreadReplies = 0,
  presence,
  children,
  onActions,
  onAuthor,
  onThread,
  onThreadPreload,
}: {
  message: Message;
  grouped: boolean;
  highlighted: boolean;
  /** New replies in this message's thread since the person last read it. */
  unreadReplies?: number;
  /** The author's presence dot, beside their avatar. */
  presence?: ReactNode;
  children: ReactNode;
  onActions?: () => void;
  onAuthor?: () => void;
  onThread?: () => void;
  /** Starts reading the thread as the finger lands on its link. */
  onThreadPreload?: () => void;
}) {
  const deleted = !!message.deletedAt;
  const screenReader = useScreenReaderEnabled();
  const showMore = !!onActions && (Platform.OS === "web" || screenReader);
  // An agent's reply that arrives while the person watches fades in, as on the web.
  const arrived = useArrivedLive(message.createdAt) && message.authorType === "agent";
  const entering = useEnterMotion("fade");
  const avatar = <MessageAvatar message={message} presence={presence} />;
  const replies = countLabel(message.replyCount, "reply", "replies");
  return (
    <Animated.View entering={arrived ? entering : undefined}>
      <MessagePressable
        onLongPress={onActions}
        testID={`message-${message.id}`}
        className={cn(
          "flex-row gap-3 px-4",
          grouped ? "py-0.5" : "pb-0.5 pt-3",
          highlighted && "bg-primary/10",
        )}
      >
        <View className="w-8">
          {!grouped && onAuthor ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 rounded-full p-0"
              onPress={onAuthor}
              accessibilityLabel={`Profile of ${message.authorName}`}
              hitSlop={8}
            >
              {avatar}
            </Button>
          ) : null}
          {!grouped && !onAuthor ? avatar : null}
        </View>
        <View className="min-w-0 flex-1">
          {!grouped ? (
            <View className="flex-row items-baseline gap-2">
              <Text className="shrink text-[15px] font-semibold" numberOfLines={1}>
                {message.authorName}
              </Text>
              <Text className="text-xs text-muted-foreground">
                {messageTime(message.createdAt)}
              </Text>
              {message.authorExternal ? (
                <View className="rounded-sm bg-muted px-1.5 py-0.5">
                  <Text className="text-xs text-muted-foreground">External</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {deleted ? (
            <Text className="text-[15px] italic text-muted-foreground">
              This message was deleted.
            </Text>
          ) : (
            children
          )}
          {onThread && message.replyCount > 0 ? (
            <Button
              variant="ghost"
              accessibilityRole="button"
              accessibilityLabel={unreadReplies ? `${replies}, ${unreadReplies} new` : replies}
              onPress={onThread}
              onPressIn={onThreadPreload}
              className="min-h-11 flex-row items-center gap-1.5 self-start px-0 py-0"
              hitSlop={4}
            >
              <Icon as={MessageSquare} className="size-4 text-primary" />
              <Text className="text-sm font-medium tabular-nums text-primary">{replies}</Text>
              {unreadReplies > 0 ? (
                <CountBadge
                  label={`${unreadReplies > 99 ? "99+" : unreadReplies} new`}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />
              ) : null}
            </Button>
          ) : null}
        </View>
        {showMore ? (
          <Button
            variant="outline"
            size="icon"
            className={cn(
              "absolute right-3 top-1 size-8 rounded-md",
              Platform.select({
                web: "opacity-0 focus-visible:opacity-100 group-hover/message:opacity-100",
              }),
            )}
            hitSlop={8}
            onPress={onActions}
            accessibilityLabel="Open message actions"
          >
            <Icon as={Ellipsis} className="size-4 text-muted-foreground" />
          </Button>
        ) : null}
      </MessagePressable>
    </Animated.View>
  );
}
