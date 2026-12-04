import { canRemoveMember } from "@substrate/contracts/messaging/permissions";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { Composer } from "../composer/composer";
import { MessageList } from "../messages/list/message-list";
import { useMessageHistory } from "../messages/use-message-history";
import { ThreadPane } from "../threads/thread-pane";
import { ConversationActions } from "./actions/conversation-actions";
import {
  ConversationRecordSheet,
  ConversationSource,
  DiscussionSubjectIcon,
  DiscussionSubjectLink,
} from "./conversation-source";
import { EmptyConversation } from "./empty-conversation";
import type { HeaderMember } from "./header/conversation-header";
import { LeftChannelNotice } from "./left-channel-notice";
import { AddMembersDialog } from "./members/add-members-dialog";
import { RemoveMemberDialog } from "./members/remove-member-action";
import type { MessageTarget } from "@/api/context/links";
import {
  AgentWorkMessages,
  AgentWorkNotice,
} from "@/components/agent-work/conversation/agent-work-slot";
import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { ConversationTurnTranscript } from "@/components/agent-work/transcript/conversation-turn-transcript";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { ConversationLinks } from "@/components/links/conversation-links";
import { ChannelMeetingAction } from "@/components/meetings/conversation/channel-meeting-action";
import { threadMeetingTarget } from "@/components/meetings/conversation/meeting-scope";
import { ConversationPane as ConversationPaneView } from "@/components/messaging/conversations/conversation-pane-view";
import { JumpToLatest, OlderMessages } from "@/components/messaging/messages/message-history";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { ThreadPaneFrame } from "@/components/messaging/threads/thread-pane-frame";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { preferences, usePreference } from "@/lib/device-preferences";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { messageTargetOptions } from "@/queries/context/links";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { useConversationRead, useOpeningUnread } from "@/queries/messaging/unread/read-state";
import { UserMinus, UserPlus } from "lucide-react";

export function ConversationPane({
  conversation,
  messageId,
  turnId,
  header,
  onNavigate,
  source,
  sheet = false,
}: {
  conversation: Conversation;
  messageId?: string;
  turnId?: string;
  header?: ReactNode;
  onNavigate?: (target: { messageId?: string; turnId?: string }) => void;
  source?: MessageSource;
  sheet?: boolean;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const navigate = useNavigate();
  const dismiss = usePanelReturn();
  const navigateConversation = useConversationNavigation(
    organizationId,
    conversation.id,
    source,
    onNavigate,
  );
  const { join } = useConversationManagement(organizationId);
  const { subject } = conversation;
  const target = useMessageTarget(organizationId, conversation.id, messageId);
  const dialog = useStateDialog<
    { kind: "addMembers" } | { kind: "removeMember"; member: HeaderMember }
  >();
  const addingMembers = dialog.value?.kind === "addMembers";
  const { messages, history, loadOlder, timeline, unread } = useConversationTimeline(
    {
      organizationId,
      conversationId: conversation.id,
      aroundMessageId: target.data?.root.id,
    },
    messageId && !turnId ? target.data?.root.id : undefined,
  );
  const resource = resourceState(messages);
  const transcript = (openTurnId?: string) =>
    navigateConversation({ messageId, turnId: openTurnId });
  return (
    <ConversationAgentWork conversation={conversation} onTranscript={transcript}>
      <AgentWorkMessages
        messageIds={new Set(timeline.map((message) => message.id))}
        threadId={null}
      >
        <ConversationPaneView
          header={header}
          conversation={resource.status === "unavailable" ? null : conversation}
          viewerId={userId}
          subject={
            subject
              ? {
                  icon: <DiscussionSubjectIcon subject={subject} />,
                  link: <DiscussionSubjectLink subject={subject} />,
                }
              : undefined
          }
          source={source && <ConversationSource source={source} />}
          sheet={
            <ConversationRecordSheet
              conversation={conversation}
              source={source}
              open={sheet}
              onClose={() => dismiss({ sheet: undefined })}
            />
          }
          renderMemberAction={(member) =>
            canRemoveMember(conversation, userId, member) ? (
              <RowActions label={`Actions for ${member.name}`}>
                <RowAction
                  destructive
                  label={`Remove ${member.name}`}
                  onClick={() => dialog.open({ kind: "removeMember", member })}
                >
                  <UserMinus aria-hidden="true" />
                </RowAction>
              </RowActions>
            ) : null
          }
          state={resource.status}
          error={messages.error}
          onRetry={() => void messages.refetch()}
          addMembers={
            <>
              <IconAction
                label="Add people and agents"
                onClick={(event) =>
                  addingMembers
                    ? dialog.close()
                    : dialog.open({ kind: "addMembers" }, event.currentTarget)
                }
                aria-expanded={addingMembers}
              >
                <UserPlus />
              </IconAction>
              {addingMembers && (
                <AddMembersDialog
                  organizationId={organizationId}
                  conversation={conversation}
                  onClose={dialog.close}
                  onRestoreFocus={dialog.restoreFocus}
                />
              )}
            </>
          }
          messages={
            <ConversationMessages
              conversation={conversation}
              target={target}
              timeline={timeline}
              unread={unread}
              history={history}
              onOlder={() => loadOlder(timeline[0]?.id)}
              onThread={(id) => navigateConversation({ messageId: id })}
            />
          }
          actions={
            <>
              {conversation.joined && ["channel", "dm", "group"].includes(conversation.kind) && (
                <ChannelMeetingAction organizationId={organizationId} conversation={conversation} />
              )}
              <ConversationLinks
                conversationId={conversation.id}
                onMessage={(id) => navigateConversation({ messageId: id })}
              />
              {!subject && (
                <ConversationActions
                  conversation={conversation}
                  onRemoved={() =>
                    navigate({ to: "/messages", search: { workspaceId: organizationId } })
                  }
                />
              )}
            </>
          }
          leftNotice={
            <LeftChannelNotice
              pending={join.isPending}
              error={join.error}
              onJoin={() => join.mutate(conversation.id)}
            />
          }
          composer={<ConversationComposer conversation={conversation} />}
          thread={
            <ConversationAside
              conversation={conversation}
              messageId={messageId}
              turnId={turnId}
              target={target}
              timeline={timeline}
              onTranscriptClose={() => dismiss({ turnId: undefined })}
              onThreadClose={() => dismiss({ messageId: undefined, turnId: undefined })}
            />
          }
        />
        {dialog.value?.kind === "removeMember" && (
          <RemoveMemberDialog
            conversationId={conversation.id}
            member={dialog.value.member}
            publicChannel={conversation.kind === "channel" && !conversation.private}
            onClose={dialog.close}
          />
        )}
      </AgentWorkMessages>
    </ConversationAgentWork>
  );
}

function useConversationNavigation(
  organizationId: string,
  conversationId: string,
  source?: MessageSource,
  onNavigate?: (target: { messageId?: string; turnId?: string }) => void,
) {
  const navigate = useNavigate();
  return (target: { messageId?: string; turnId?: string }) => {
    if (onNavigate) return onNavigate(target);
    const link = messageLink(organizationId, conversationId, undefined, source);
    void navigate({
      ...link,
      search: (previous) => ({
        ...previous,
        ...link.search,
        messageId: undefined,
        turnId: undefined,
        ...target,
      }),
      resetScroll: false,
    });
  };
}

function useMessageTarget(organizationId: string, conversationId: string, messageId?: string) {
  return useQuery(messageTargetOptions(organizationId, conversationId, messageId));
}

type ConversationTimeline = ReturnType<typeof useConversationTimeline>;

function ConversationMessages({
  conversation,
  target,
  timeline,
  unread,
  history,
  onOlder,
  onThread,
}: {
  conversation: Conversation;
  target: ReturnType<typeof useMessageTarget>;
  timeline: ConversationTimeline["timeline"];
  unread: ConversationTimeline["unread"];
  history: ConversationTimeline["history"];
  onOlder: () => void;
  onThread: (messageId: string) => void;
}) {
  const openingPosition = usePreference(preferences.conversationOpening);
  if (target.error)
    return (
      <ErrorState
        variant="compact"
        title="Message unavailable"
        onRetry={() => void target.refetch()}
      />
    );
  if (timeline.length === 0) return <EmptyConversation conversation={conversation} />;
  return (
    <MessageList
      key={conversation.id}
      {...unread}
      openingPosition={openingPosition}
      messages={timeline}
      conversationId={conversation.id}
      olderPage={history.hasPrevious}
      sending={history.sending}
      canPost={conversation.canPost}
      header={<OlderMessages {...history} onOlder={onOlder} />}
      footer={<JumpToLatest {...history} />}
      onThread={onThread}
    />
  );
}

function ConversationAside({
  conversation,
  messageId,
  turnId,
  target,
  timeline,
  onTranscriptClose,
  onThreadClose,
}: {
  conversation: Conversation;
  messageId?: string;
  turnId?: string;
  target: ReturnType<typeof useMessageTarget>;
  timeline: ConversationTimeline["timeline"];
  onTranscriptClose: () => void;
  onThreadClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  if (turnId)
    return (
      <ConversationTurnTranscript
        key={turnId}
        conversation={conversation}
        turnId={turnId}
        onClose={onTranscriptClose}
      />
    );
  if (!messageId || target.error) return null;
  const root = timeline.find((message) => message.id === messageId && !message.threadId);
  const thread: Pick<MessageTarget, "root" | "message"> | undefined =
    target.data ?? (root && { root, message: root });
  const activeThreadId = thread?.root.id;
  return (
    <ThreadPaneFrame
      conversationLabel={conversationTextLabel(conversation)}
      onClose={onThreadClose}
      actions={
        thread &&
        conversation.joined &&
        ["channel", "dm", "group"].includes(conversation.kind) && (
          <ChannelMeetingAction
            organizationId={organizationId}
            conversation={conversation}
            threadHeader
            {...threadMeetingTarget(thread.root)}
          />
        )
      }
    >
      {activeThreadId ? (
        <ThreadPane
          key={activeThreadId}
          conversationId={conversation.id}
          threadId={activeThreadId}
          contextMessageIds={timeline.map((message) => message.id)}
          root={thread.root}
          targetMessage={thread.message}
          canPost={conversation.canPost}
        />
      ) : (
        <MessageLoading label="Loading replies" />
      )}
    </ThreadPaneFrame>
  );
}

function useConversationTimeline(
  options: Parameters<typeof useMessageHistory>[0],
  openThreadId?: string,
) {
  const { messages, history, loadOlder } = useMessageHistory(options);
  const timeline = messages.data ?? [];
  const opening = useOpeningUnread(options.organizationId, options.conversationId, openThreadId);
  const [latestVisibleIn, setLatestVisibleIn] = useState<string>();
  const canMarkRead =
    opening.ready &&
    latestVisibleIn === options.conversationId &&
    !messages.error &&
    !messages.isPlaceholderData &&
    !history.hasPrevious;
  useConversationRead(
    options.organizationId,
    options.conversationId,
    canMarkRead ? timeline.at(-1)?.id : undefined,
  );
  return {
    messages,
    history,
    loadOlder,
    timeline,
    unread: {
      firstUnreadMessageId: opening.messageId,
      unreadReplies: opening.unreadReplies,
      positionReady: opening.ready,
      onLatestVisibleChange: (visible: boolean) =>
        setLatestVisibleIn(visible ? options.conversationId : undefined),
    },
  };
}

function ConversationComposer({ conversation }: { conversation: Conversation }) {
  return (
    <>
      <AgentWorkNotice threadId={null} />
      {conversation.canPost ? (
        <Composer
          conversationId={conversation.id}
          label={`Message ${conversationTextLabel(conversation)}`}
        />
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          Can view this discussion. Comment access is required to send messages.
        </p>
      )}
    </>
  );
}
