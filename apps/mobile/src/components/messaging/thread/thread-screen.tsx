import { useRef, useState } from "react";
import { View } from "react-native";

import { Composer } from "../composer/composer";
import {
  AgentWork,
  useVisibleMessages,
  type AgentWorkMount,
} from "../conversation/agent-work-mount";
import { ProfileSheet } from "../conversation/profile-sheet";
import { MessageItem, type MessageNavigation } from "../messages/message-item";
import { MessageTimeline } from "../messages/message-timeline";
import { KeyboardAvoidingView } from "../shared/keyboard";
import { canCall, MeetingAction } from "@/components/meetings/conversation/meeting-action";
import { ReconnectingNotice } from "@/components/presence/reconnecting-notice";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { conversationLabel } from "@/features/messaging/conversations/conversation-rules";
import { countLabel } from "@/features/messaging/format";
import { useConversation } from "@/features/messaging/queries/conversations/use-conversations";
import {
  useMessageContexts,
  useMessageHistory,
  useThreadRoot,
} from "@/features/messaging/queries/messages/use-messages";
import {
  useOpeningUnread,
  useThreadFollowing,
} from "@/features/messaging/queries/read/use-read-state";
import type {
  MessageSource,
  MessagingConversationTarget,
  MessagingProfileTarget,
} from "@/features/messaging/types";
import { useViewing } from "@/features/presence/use-presence";
import { errorText } from "@/features/records/format";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import type { RecordTarget } from "@/lib/navigation";
import { captureToast } from "@/lib/toast";
import { ArrowLeft, Bell, BellOff } from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export type ThreadScreenProps = {
  organizationId: string;
  conversationId: string;
  threadId: string;
  onBack: () => void;
  onOpenRecord: (target: RecordTarget) => void;
  onOpenProfile?: (target: MessagingProfileTarget) => void;
  onOpenConversation?: (target: MessagingConversationTarget) => void;
  onOpenMessage?: (conversationId: string, messageId: string) => void;
  onCreateFromMessage?: (source: MessageSource) => void;
  /** The agent-work feature's component, which fills the screen's agent work slots. */
  agentWork?: AgentWorkMount;
};

export function ThreadScreen({
  organizationId,
  conversationId,
  threadId,
  onBack,
  onOpenRecord,
  onOpenProfile,
  onOpenConversation,
  onOpenMessage,
  onCreateFromMessage,
  agentWork,
}: ThreadScreenProps) {
  const { conversation } = useConversation(organizationId, conversationId);
  const root = useThreadRoot(organizationId, conversationId, threadId);
  const rootContext = useMessageContexts(
    organizationId,
    conversationId,
    root.data ? [[root.data]] : [],
  );
  // Opening the thread clears its own reply badge in the conversation behind it.
  useOpeningUnread(organizationId, conversationId, threadId);
  const visible = useVisibleMessages();
  // The timeline reads the same replies; agent work anchors to the root and the loaded replies.
  const replies = useMessageHistory(organizationId, conversationId, threadId);
  const showMessage = useRef<((messageId: string) => void) | null>(null);
  useViewing(conversationId, threadId);
  const [profile, setProfile] = useState<string>();
  const openProfile = (actorId: string) => {
    if (onOpenProfile) onOpenProfile({ organizationId, conversationId, actorId });
    else setProfile(actorId);
  };
  const navigation: MessageNavigation = {
    onOpenRecord,
    onOpenConversation,
    onOpenMessage,
    onOpenProfile: openProfile,
    onCreateFromMessage,
    onOpenThread: onOpenConversation
      ? (id) => {
          if (id !== threadId) onOpenConversation({ conversationId, threadId: id });
        }
      : undefined,
  };
  const canPost = conversation?.canPost ?? false;
  const canFollow = !!conversation && conversation.joined && conversation.kind !== "discussion";
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]} testID="thread-screen">
      <View className="h-12 flex-row items-center border-b border-border pr-1">
        <Button
          variant="ghost"
          size="icon"
          onPress={onBack}
          accessibilityLabel="Back to conversation"
        >
          <Icon as={ArrowLeft} className="size-5 text-foreground" />
        </Button>
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-semibold" accessibilityRole="header">
            Thread
          </Text>
          {conversation ? (
            <Text className="text-xs text-muted-foreground" numberOfLines={1}>
              {conversationLabel(conversation)}
            </Text>
          ) : null}
        </View>
        {root.data && conversation && canCall(conversation) ? (
          <MeetingAction
            organizationId={organizationId}
            conversation={conversation}
            threadRoot={root.data}
          />
        ) : null}
        {canFollow ? (
          <FollowThread
            organizationId={organizationId}
            conversationId={conversationId}
            threadId={threadId}
          />
        ) : null}
      </View>
      <KeyboardAvoidingView className="flex-1">
        <ReconnectingNotice edge="top" />
        {root.isPending ? <LoadingRows rows={3} label="Loading thread" /> : null}
        {root.error && !root.data ? (
          <ErrorState error={root.error} noun="this thread" onRetry={() => void root.refetch()} />
        ) : null}
        {root.data && conversation ? (
          <AgentWork
            mount={agentWork}
            organizationId={organizationId}
            conversation={conversation}
            threadId={threadId}
            messageIds={new Set([threadId, ...replies.messages.map((message) => message.id)])}
            visibleMessages={visible}
            onShowMessage={(messageId) => showMessage.current?.(messageId)}
          >
            {(slots) => (
              <>
                <MessageTimeline
                  organizationId={organizationId}
                  conversationId={conversationId}
                  threadId={threadId}
                  canPost={canPost}
                  navigation={navigation}
                  emptyTitle="No replies yet"
                  below={
                    slots.below
                      ? (message) =>
                          slots.below!({
                            id: message.id,
                            fromAgent: message.authorType === "agent",
                          })
                      : undefined
                  }
                  onVisibleMessages={agentWork ? (ids) => visible.set(ids) : undefined}
                  showMessageRef={showMessage}
                  header={
                    <View>
                      <View className="border-b border-border pb-2">
                        <MessageItem
                          organizationId={organizationId}
                          conversationId={conversationId}
                          message={root.data}
                          context={rootContext.byMessage.get(root.data.id)}
                          contextLoading={rootContext.loading}
                          contextError={rootContext.error}
                          grouped={false}
                          canPost={canPost}
                          navigation={{ ...navigation, onOpenThread: undefined }}
                        />
                        <Text className="px-4 pt-2 text-xs font-medium text-muted-foreground">
                          {root.data.replyCount
                            ? countLabel(root.data.replyCount, "reply", "replies")
                            : "No replies yet"}
                        </Text>
                      </View>
                      {/* Agents reply in the thread, so their work waits where the reply will appear. */}
                      {slots.below?.({
                        id: root.data.id,
                        fromAgent: root.data.authorType === "agent",
                      })}
                    </View>
                  }
                />
                {slots.aboveComposer}
                {canPost ? (
                  <Composer
                    organizationId={organizationId}
                    conversationId={conversationId}
                    threadId={threadId}
                    label="Reply in thread"
                  />
                ) : (
                  <Text className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
                    Comment access is required to reply.
                  </Text>
                )}
              </>
            )}
          </AgentWork>
        ) : null}
      </KeyboardAvoidingView>
      {profile ? (
        <ProfileSheet
          organizationId={organizationId}
          conversationId={conversationId}
          actorId={profile}
          onMessage={
            onOpenConversation ? (id) => onOpenConversation({ conversationId: id }) : undefined
          }
          onClose={() => setProfile(undefined)}
        />
      ) : null}
    </SafeAreaView>
  );
}

/** Follows or unfollows a thread: its replies count as unread and notify only while followed. */
function FollowThread({
  organizationId,
  conversationId,
  threadId,
}: {
  organizationId: string;
  conversationId: string;
  threadId: string;
}) {
  const { state, follow } = useThreadFollowing(organizationId, conversationId, threadId);
  if (!state.data) return null;
  const following = state.data.following;
  return (
    <Button
      variant="ghost"
      size="icon"
      accessibilityLabel={following ? "Unfollow thread" : "Follow thread"}
      accessibilityState={{ selected: following, disabled: follow.isPending }}
      disabled={follow.isPending}
      onPress={() => {
        haptic("selection");
        const feedback = captureToast();
        follow.mutate(!following, {
          onError: (error) =>
            feedback.error(errorText(error, "Couldn’t change following. Try again.")),
        });
      }}
    >
      <Icon as={following ? BellOff : Bell} className="size-5 text-foreground" />
    </Button>
  );
}
