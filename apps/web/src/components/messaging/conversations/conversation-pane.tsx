import { conversationName } from "@substrate/contracts/messaging/conversations";
import { canJoin, canManageOwnAgents } from "@substrate/contracts/messaging/permissions";
import { recordTypes } from "@substrate/contracts/records";

import { useNavigate } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { Composer } from "../composer/composer";
import { MessageList } from "../messages/list/message-list";
import { useMessageStream } from "../messages/use-message-history";
import { ConversationAside } from "../threads/thread-pane";
import { ConversationRecordSheet } from "./conversation-source";
import { ConversationTarget } from "./conversation-target";
import { ConversationHeader } from "./header/conversation-header";
import { ConversationPaneHeader } from "./header/conversation-pane-header";
import { AgentWorkMessages } from "@/components/agent-work/conversation/agent-work-slot";
import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { preferences, usePreference } from "@/lib/device-preferences";
import {
  conversationLabel,
  conversationTextLabel,
  type Conversation,
} from "@/lib/messaging/conversations";
import { messageThreadId } from "@/lib/messaging/message-navigation";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { useOpeningUnread } from "@/queries/messaging/unread/read-state";
import type { useConversationTarget } from "@/queries/messaging/use-conversation-target";
import { cn } from "cn";
import { Hash } from "lucide-react";

type ConversationPaneProps = {
  conversation: Conversation;
  messageId?: string;
  messageView?: "auto";
  turnId?: string;
  header?: ReactNode;
  onNavigate?: (target: { messageId?: string; turnId?: string }) => void;
  source?: MessageSource;
  sheet?: boolean;
};

export function ConversationPane(props: ConversationPaneProps) {
  const { organizationId } = useWorkspaceScope();
  return (
    <ConversationTarget
      organizationId={organizationId}
      conversationId={props.conversation.id}
      messageId={props.messageId}
      messageView={props.messageView}
      redirectMoved={!props.onNavigate}
    >
      {(target) => <ConversationView {...props} target={target} />}
    </ConversationTarget>
  );
}

function useConversationStream(
  organizationId: string,
  conversationId: string,
  messageId: string | undefined,
  turnId: string | undefined,
  rootId: string | undefined,
) {
  const opening = useOpeningUnread(
    organizationId,
    conversationId,
    messageId && !turnId ? rootId : undefined,
  );
  const openingPosition = usePreference(preferences.conversationOpening);
  const aroundMessageId =
    rootId ??
    (!messageId && openingPosition === "unread" ? (opening.messageId ?? undefined) : undefined);
  const readReady = opening.ready && (!messageId || rootId !== undefined);
  const stream = useMessageStream({ organizationId, conversationId, aroundMessageId, readReady });
  return {
    ...stream,
    position: {
      firstUnreadMessageId: opening.messageId,
      unreadReplies: opening.unreadReplies,
      positionReady: readReady && !stream.messages.isPlaceholderData,
      openingPosition,
    },
  };
}

function emptyTitle(conversation: Conversation, title: string) {
  const { subject, kind } = conversation;
  if (subject) return `${recordTypes[subject.entityType].label} discussion`;
  if (kind === "channel")
    return `Welcome to ${conversationLabel({ kind, private: conversation.private, name: title })}`;
  return `Your conversation with ${title}`;
}

function ConversationView({
  conversation,
  messageId,
  messageView,
  turnId,
  header,
  onNavigate,
  source,
  sheet = false,
  target,
}: ConversationPaneProps & {
  target: ReturnType<typeof useConversationTarget>;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const navigate = useNavigate();
  const dismiss = usePanelReturn();

  const navigateConversation = (target: { messageId?: string; turnId?: string }) => {
    if (onNavigate) return onNavigate(target);
    const link = messageLink(organizationId, conversation.id, undefined, source);
    void navigate({
      ...link,
      search: (previous) => ({
        ...previous,
        ...link.search,
        messageId: undefined,
        messageView: undefined,
        turnId: undefined,
        ...target,
      }),
      resetScroll: false,
    });
  };

  const threadMessageId = messageThreadId(messageId, messageView, target.data);
  const activeThreadId =
    !turnId && threadMessageId ? (target.data?.root.id ?? threadMessageId) : undefined;
  const highlightedMessageId =
    messageView === "auto" || target.data?.message.threadId ? messageId : undefined;

  const {
    messages,
    rows: timeline,
    resource,
    history,
    onLatestVisibleChange,
    position,
  } = useConversationStream(
    organizationId,
    conversation.id,
    messageId,
    turnId,
    target.data?.root.id,
  );
  const unavailable = resource.status === "unavailable";
  const blocked = unavailable || resource.status === "error";
  const title = unavailable ? "Conversation unavailable" : conversationName(conversation);
  const openMessage = (id: string) => navigateConversation({ messageId: id });
  let paneHeader = header;
  if (header === undefined) {
    paneHeader = blocked ? (
      <ConversationHeader
        title={title}
        viewerId={userId}
        visibility={unavailable ? undefined : conversation}
      />
    ) : (
      <ConversationPaneHeader
        key={`${conversation.id}:${conversation.canManage}:${canManageOwnAgents(conversation)}`}
        conversation={conversation}
        title={title}
        source={source}
        onMessage={openMessage}
      />
    );
  }

  let messageContent: ReactNode;
  if (blocked)
    messageContent = (
      <PaneState
        label={unavailable ? title : "Couldn’t load messages"}
        description={
          unavailable ? "This conversation was removed or you no longer have access." : undefined
        }
        error={messages.error}
        onRetry={unavailable ? undefined : () => messages.refetch()}
      />
    );
  else if (resource.status === "loading")
    messageContent = <MessageLoading label="Loading messages" />;
  else if (target.error)
    messageContent = (
      <ErrorState
        variant="compact"
        title="Message unavailable"
        onRetry={() => void target.refetch()}
      />
    );
  else
    messageContent = (
      <MessageList
        key={conversation.id}
        {...position}
        onLatestVisibleChange={onLatestVisibleChange}
        messages={timeline}
        linkedMessageId={messageId}
        highlightedMessageId={highlightedMessageId}
        activeThreadId={activeThreadId}
        header={
          timeline.length === 0 && (
            <div className="px-4 wrap-anywhere">
              <ContentNotice title={emptyTitle(conversation, title)} />
            </div>
          )
        }
        conversationId={conversation.id}
        history={history}
        canPost={conversation.canPost}
        canMoveThreads={!conversation.partner && conversation.canPost}
        onThread={openMessage}
      />
    );

  const view = conversation.subject ? "discussion" : "open";
  return (
    <ConversationAgentWork
      conversation={conversation}
      onTranscript={(openTurnId) => navigateConversation({ messageId, turnId: openTurnId })}
    >
      <AgentWorkMessages
        messageIds={new Set(timeline.map((message) => message.id))}
        threadId={null}
      >
        <PageLayout key={blocked ? "blocked" : view} id="conversation" aria-label="Conversation">
          <PageContent role="region" aria-label={title}>
            <PageBody
              variant="pane"
              header={paneHeader}
              footer={blocked ? undefined : <ConversationFooter conversation={conversation} />}
            >
              <div
                className={cn(
                  "contents",
                  !activeThreadId &&
                    "[&_[data-slot=markdown-code-block]]:mx-0 [&_[data-slot=markdown-diagram]]:mx-0",
                )}
              >
                {messageContent}
              </div>
            </PageBody>
          </PageContent>
          {!blocked && (
            <>
              <ConversationAside
                conversation={conversation}
                messageId={threadMessageId}
                turnId={turnId}
                target={target}
                timeline={timeline}
                onTranscriptClose={() => dismiss({ turnId: undefined })}
                onThreadClose={() => dismiss({ messageId: undefined, turnId: undefined })}
              />
              <ConversationRecordSheet
                conversation={conversation}
                open={sheet}
                onClose={() => dismiss({ sheet: undefined })}
              />
            </>
          )}
        </PageLayout>
      </AgentWorkMessages>
    </ConversationAgentWork>
  );
}

function ConversationFooter({ conversation }: { conversation: Conversation }) {
  const { organizationId } = useWorkspaceScope();
  const { join } = useConversationManagement(organizationId);
  const prompt = conversation.kind === "agent_dm" ? "Start a new topic with" : "Message";
  return (
    <>
      {!conversation.subject && canJoin(conversation) && (
        <div className="mx-3 mb-1">
          <InlineNotice
            icon={Hash}
            error={
              join.error && actionErrorMessage(join.error, "Couldn't join this channel. Try again.")
            }
            action={
              <PendingButton
                size="sm"
                pending={join.isPending}
                onClick={() => join.mutate(conversation.id)}
              >
                Join channel
              </PendingButton>
            }
          >
            You’re not in this channel. Join it, or post a message, to add it to your sidebar.
          </InlineNotice>
        </div>
      )}
      {conversation.canPost ? (
        <Composer
          conversationId={conversation.id}
          label={`${prompt} ${conversationTextLabel(conversation)}`}
        />
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {conversation.archived
            ? "Archived. Existing calls and agent work can finish. New activity is disabled."
            : "Can view this discussion. Comment access is required to send messages."}
        </p>
      )}
    </>
  );
}
