import type { WorkMood } from "@substrate/contracts/agent-work/presentation/status";

import type { ReactNode } from "react";
import { View } from "react-native";

import { AgentFace } from "../shared/agent-face";
import { PersonAvatar } from "../shared/person-avatar";
import {
  MessageAgentBadge,
  MessageAgentStatus,
  useMessageAgentMood,
} from "@/components/agent-work/conversation";
import { MessagePressable } from "@/components/gestures/message-pressable";
import { useArrivedLive, useEnterMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/count-badge";
import { Pressable } from "@/components/ui/pressable";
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
  mood,
}: {
  message: Pick<Message, "authorType" | "authorName" | "authorAvatar" | "authorImage">;
  presence?: ReactNode;
  mood?: WorkMood;
}) {
  // The web message author's `ActorAvatar size="lg"`.
  return (
    <View>
      {message.authorType === "agent" ? (
        <AgentFace name={message.authorName} code={message.authorAvatar} mood={mood} size="lg" />
      ) : (
        <PersonAvatar name={message.authorName} image={message.authorImage} size="lg" />
      )}
      {presence}
    </View>
  );
}

/**
 * A message's author avatar with the agent's work mood and work dot. Reading them here, not in the
 * row, keeps agent work changes from rendering whole message rows again.
 */
function AuthorAvatar({ message, presence }: { message: Message; presence?: ReactNode }) {
  const mood = useMessageAgentMood(message.id);
  return (
    <View className="relative">
      <MessageAvatar message={message} presence={presence} mood={mood ?? undefined} />
      <MessageAgentBadge messageId={message.id} />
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
  // The web phone layout shows this button on every message, beside the long press.
  const showMore = !!onActions;
  // An agent's reply that arrives while the person watches fades in, as on the web.
  const arrived = useArrivedLive(message.createdAt) && message.authorType === "agent";
  const entering = useEnterMotion("fade");
  const avatar = <AuthorAvatar message={message} presence={presence} />;
  const replies = countLabel(message.replyCount, "reply", "replies");
  return (
    <Animated.View entering={arrived ? entering : undefined}>
      <MessagePressable
        onLongPress={onActions}
        testID={`message-${message.id}`}
        className={cn(
          "flex-row gap-3 px-4",
          grouped ? "py-0.5" : "pb-0.5 pt-2",
          showMore && "pr-12",
          highlighted && "bg-row-selected",
        )}
      >
        {highlighted ? <View className="absolute inset-y-0 left-0 w-0.5 bg-primary" /> : null}
        <View className="w-9 flex-row justify-end">
          {!grouped && onAuthor ? (
            <Pressable
              className="mt-0.5"
              onPress={onAuthor}
              accessibilityRole="button"
              accessibilityLabel={`Profile of ${message.authorName}`}
              hitSlop={8}
            >
              {avatar}
            </Pressable>
          ) : null}
          {!grouped && !onAuthor ? <View className="mt-0.5">{avatar}</View> : null}
        </View>
        <View className="min-w-0 flex-1">
          {!grouped ? (
            <View className="flex-row flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <Text className="shrink text-sm font-semibold" numberOfLines={1}>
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
              {message.authorType === "agent" ? (
                <View className="min-w-0 flex-1 flex-row self-center">
                  <MessageAgentStatus messageId={message.id} />
                </View>
              ) : null}
            </View>
          ) : null}
          {deleted ? (
            <Text className="text-sm italic text-muted-foreground">Message deleted</Text>
          ) : (
            children
          )}
          {onThread && message.replyCount > 0 ? (
            <Button
              variant="link"
              size="xs"
              className="mt-1 self-start"
              accessibilityLabel={unreadReplies ? `${replies}, ${unreadReplies} new` : replies}
              onPress={onThread}
              onPressIn={onThreadPreload}
            >
              <Icon as={MessageSquare} />
              <Text className="tabular-nums">{replies}</Text>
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
          <View className="absolute right-1 top-0">
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              onPress={onActions}
              accessibilityLabel="Open message actions"
            >
              <Icon as={Ellipsis} />
            </Button>
          </View>
        ) : null}
      </MessagePressable>
    </Animated.View>
  );
}
