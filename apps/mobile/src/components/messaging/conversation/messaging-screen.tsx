import { canJoin, canManageOwnAgents } from "@substrate/contracts/messaging/permissions";
import { visitConversation } from "@substrate/contracts/messaging/sidebar-rows";
import { recordTypes } from "@substrate/contracts/records";

import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Composer } from "../composer/composer";
import { MessageTimeline } from "../messages/message-timeline";
import { KeyboardAvoidingView } from "../shared/keyboard";
import { AgentWork, useVisibleMessages, type AgentWorkMount } from "./agent-work-mount";
import { ConversationDetailsSheet } from "./conversation-details-sheet";
import { ConversationHeader } from "./conversation-header";
import { ProfileSheet } from "./profile-sheet";
import { SharedLinksSheet } from "./shared-links-sheet";
import { ReconnectingNotice } from "@/components/presence/reconnecting-notice";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { conversationLabel } from "@/features/messaging/conversations/conversation-rules";
import { messagingPreferences, usePreference } from "@/features/messaging/preferences";
import { useConversationManagement } from "@/features/messaging/queries/conversations/use-conversation-management";
import { useConversation } from "@/features/messaging/queries/conversations/use-conversations";
import {
  useMessageHistory,
  useMessageLocation,
  usePrefetchHistory,
  useMessageTarget,
} from "@/features/messaging/queries/messages/use-messages";
import { useOpeningUnread } from "@/features/messaging/queries/read/use-read-state";
import { useMessagingScope } from "@/features/messaging/scope";
import type {
  Conversation,
  MessageSource,
  MessagingConversationTarget,
  MessagingProfileTarget,
} from "@/features/messaging/types";
import { useViewing } from "@/features/presence/use-presence";
import { EmptyState, ErrorState, LoadingRows, MutationError } from "@/features/records/ui/states";
import { recordTargetFor, type RecordTarget } from "@/lib/navigation";
import { Unlink } from "lucide-react-native";

export type MessagingScreenProps = {
  organizationId: string;
  conversationId: string | undefined;
  targetMessageId?: string;
  onOpenThread: (threadId: string, conversationId?: string) => void;
  onCreateFromMessage?: (source: MessageSource) => void;
  onOpenRecord: (target: RecordTarget) => void;
  onOpenProfile?: (target: MessagingProfileTarget) => void;
  onOpenConversations?: () => void;
  onOpenConversation?: (target: MessagingConversationTarget) => void;
  /** Opens a message in a conversation. `replace` swaps this screen, as for a moved thread. */
  onOpenMessage?: (conversationId: string, messageId: string, replace?: boolean) => void;
  /** Returns to the conversation list. */
  onBack?: () => void;
  /** The agent-work feature's component, which fills the screen's agent work slots. */
  agentWork?: AgentWorkMount;
};

export function MessagingScreen(props: MessagingScreenProps) {
  const { organizationId, conversationId } = props;
  const { userId } = useMessagingScope(organizationId);
  const list = useConversation(organizationId, conversationId);
  const conversation = list.conversation;

  if (list.isPending) return <LoadingRows label="Loading conversation" />;
  if (list.error && !list.data)
    return (
      <ErrorState error={list.error} noun="conversations" onRetry={() => void list.refetch()} />
    );
  if (!conversation)
    return (
      <EmptyState
        icon={Unlink}
        title="Conversation unavailable"
        description="This conversation was removed or you no longer have access."
        action={
          props.onOpenConversations ? (
            <Button size="sm" onPress={props.onOpenConversations} testID="choose-conversation">
              <Text>Choose a conversation</Text>
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <OpenConversation
      key={conversation.id}
      {...props}
      conversation={conversation}
      viewerId={userId}
    />
  );
}

function emptyTitleFor(conversation: Conversation) {
  if (conversation.subject)
    return `${recordTypes[conversation.subject.entityType].label} discussion`;
  if (conversation.kind === "channel") return `Welcome to ${conversationLabel(conversation)}`;
  return `Your conversation with ${conversationLabel(conversation)}`;
}

function OpenConversation({
  organizationId,
  conversation,
  viewerId,
  targetMessageId,
  onOpenThread,
  onOpenRecord,
  onOpenProfile,
  onOpenConversation,
  onOpenMessage,
  onCreateFromMessage,
  onBack,
  agentWork,
}: MessagingScreenProps & { conversation: Conversation; viewerId: string }) {
  const [details, setDetails] = useState(false);
  const [links, setLinks] = useState(false);
  const [profile, setProfile] = useState<string>();
  const target = useMessageTarget(organizationId, conversation.id, targetMessageId);
  // A link names the channel a thread was in when the link was copied. Find where it is now.
  const location = useMessageLocation(organizationId, target.error ? targetMessageId : undefined);
  const relocated =
    location.data && location.data.conversationId !== conversation.id ? location.data : undefined;
  const management = useConversationManagement(organizationId, conversation.id);
  const prefetch = usePrefetchHistory(organizationId);
  const visible = useVisibleMessages();
  useViewing(conversation.id);
  const opening = useOpeningUnread(organizationId, conversation.id);
  const openingPosition = usePreference(messagingPreferences.conversationOpening);

  // The Messages list shows the conversations this device visited last.
  const { userId } = useMessagingScope(organizationId);
  useEffect(() => {
    const history = messagingPreferences.recentConversations({ userId, organizationId });
    history.write(visitConversation(history.read(), conversation.id));
  }, [userId, organizationId, conversation.id]);

  const linked = target.data;
  const handled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!linked?.message.threadId || handled.current === linked.message.id) return;
    handled.current = linked.message.id;
    onOpenThread(linked.root.id, conversation.id);
  }, [linked, onOpenThread, conversation.id]);
  useEffect(() => {
    if (relocated && targetMessageId)
      onOpenMessage?.(relocated.conversationId, targetMessageId, true);
  }, [relocated, targetMessageId, onOpenMessage]);
  const [latestFor, setLatestFor] = useState<string>();
  const linkedAnchor = linked && !linked.message.threadId ? linked.message.id : undefined;
  const anchor = linkedAnchor !== latestFor ? linkedAnchor : undefined;
  // The timeline reads the same history; agent work anchors to the messages it has loaded.
  const history = useMessageHistory(organizationId, conversation.id, undefined, anchor);
  const showMessage = useRef<((messageId: string) => void) | null>(null);

  const openProfile = (actorId: string) => {
    if (onOpenProfile) onOpenProfile({ organizationId, conversationId: conversation.id, actorId });
    else setProfile(actorId);
  };
  const subject = conversation.subject;
  const subjectTarget = subject
    ? recordTargetFor(subject.entityType, subject.entityId, subject.location)
    : null;
  return (
    <View className="flex-1 bg-surface" testID="messaging-screen">
      <ConversationHeader
        conversation={conversation}
        viewerId={viewerId}
        onBack={onBack}
        onDetails={() => setDetails(true)}
        onLinks={() => setLinks(true)}
        onAgents={
          subject &&
          (canManageOwnAgents(conversation) ||
            conversation.members.some((member) => member.type === "agent"))
            ? () => setDetails(true)
            : undefined
        }
        onOpenSubject={subjectTarget ? () => onOpenRecord(subjectTarget) : undefined}
      />
      <KeyboardAvoidingView className="flex-1">
        <ReconnectingNotice edge="top" />
        <AgentWork
          mount={agentWork}
          organizationId={organizationId}
          conversation={conversation}
          messageIds={new Set(history.messages.map((message) => message.id))}
          visibleMessages={visible}
          onShowMessage={(messageId) => showMessage.current?.(messageId)}
        >
          {(slots) => (
            <>
              {target.error && !relocated && !location.isPending ? (
                <ErrorState
                  compact
                  error={target.error}
                  noun="the linked message"
                  onRetry={() => void target.refetch()}
                />
              ) : null}
              <MessageTimeline
                organizationId={organizationId}
                conversationId={conversation.id}
                aroundMessageId={anchor}
                canPost={conversation.canPost}
                canMoveThreads={
                  conversation.kind === "channel" && !conversation.partner && conversation.canPost
                }
                firstUnreadMessageId={opening.messageId}
                unreadReplies={opening.unreadReplies}
                positionReady={opening.ready}
                openingPosition={openingPosition}
                navigation={{
                  onOpenRecord,
                  onOpenThread: (threadId) => onOpenThread(threadId, conversation.id),
                  onPreloadThread: (threadId) => prefetch(conversation.id, threadId),
                  onOpenConversation,
                  onOpenMessage,
                  onOpenProfile: openProfile,
                  onCreateFromMessage,
                }}
                below={
                  slots.below
                    ? (message) =>
                        slots.below!({ id: message.id, fromAgent: message.authorType === "agent" })
                    : undefined
                }
                onVisibleMessages={agentWork ? (ids) => visible.set(ids) : undefined}
                emptyTitle={emptyTitleFor(conversation)}
                onJumpToLatest={() => setLatestFor(linkedAnchor)}
                showMessageRef={showMessage}
              />
              {slots.aboveComposer}
              {!subject && canJoin(conversation) ? (
                <View className="gap-2 border-t border-border px-4 py-3">
                  <Text className="text-sm text-muted-foreground">
                    You&apos;re not in this channel. Join it, or post a message, to add it to your
                    sidebar.
                  </Text>
                  <MutationError error={management.join.error} />
                  <Button
                    size="sm"
                    className="self-start"
                    disabled={management.join.isPending}
                    onPress={() => management.join.mutate()}
                  >
                    <Text>{management.join.isPending ? "Joining." : "Join channel"}</Text>
                  </Button>
                </View>
              ) : null}
              {conversation.canPost ? (
                <Composer
                  organizationId={organizationId}
                  conversationId={conversation.id}
                  label={`Message ${conversationLabel(conversation)}`}
                />
              ) : (
                <Text className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
                  Can view this discussion. Comment access is required to send messages.
                </Text>
              )}
            </>
          )}
        </AgentWork>
      </KeyboardAvoidingView>
      {links ? (
        <SharedLinksSheet
          organizationId={organizationId}
          conversationId={conversation.id}
          onClose={() => setLinks(false)}
          onMessage={(messageId, threadId) => {
            setLinks(false);
            if (threadId) onOpenThread(threadId, conversation.id);
            else onOpenMessage?.(conversation.id, messageId);
          }}
        />
      ) : null}
      {details ? (
        <ConversationDetailsSheet
          organizationId={organizationId}
          conversation={conversation}
          viewerId={viewerId}
          onProfile={openProfile}
          onClose={() => setDetails(false)}
        />
      ) : null}
      {profile ? (
        <ProfileSheet
          organizationId={organizationId}
          conversationId={conversation.id}
          actorId={profile}
          onMessage={
            onOpenConversation
              ? (id) => {
                  setProfile(undefined);
                  onOpenConversation({ conversationId: id });
                }
              : undefined
          }
          onClose={() => setProfile(undefined)}
        />
      ) : null}
    </View>
  );
}
