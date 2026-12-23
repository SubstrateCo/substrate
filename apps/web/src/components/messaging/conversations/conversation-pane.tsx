import { conversationName } from "@substrate/contracts/messaging/conversations";
import {
  canJoin,
  canManageOwnAgents,
  canRemoveMember,
} from "@substrate/contracts/messaging/permissions";
import { recordTypes } from "@substrate/contracts/records";

import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { Composer } from "../composer/composer";
import { MessageList } from "../messages/list/message-list";
import { useMessageStream } from "../messages/use-message-history";
import { ConversationAside } from "../threads/thread-pane";
import { ConversationActions } from "./actions/conversation-actions";
import {
  ConversationRecordSheet,
  ConversationSource,
  DiscussionOrigin,
  DiscussionSubjectIcon,
  DiscussionSubjectLink,
} from "./conversation-source";
import { ConversationTarget } from "./conversation-target";
import {
  ConversationHeader,
  ConversationPeopleSheets,
  MembersButton,
  type HeaderMember,
} from "./header/conversation-header";
import { AddMembersDialog, RemoveMemberDialog } from "./members/add-members-dialog";
import { AgentWorkMessages } from "@/components/agent-work/conversation/agent-work-slot";
import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { ConversationLinksSheet } from "@/components/links/conversation-links";
import { ChannelMeetingAction } from "@/components/meetings/conversation/channel-meeting-action";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import {
  conversationLabel,
  conversationTextLabel,
  type Conversation,
} from "@/lib/messaging/conversations";
import { messageThreadId } from "@/lib/messaging/message-navigation";
import {
  agentLink,
  assistantLink,
  messageLink,
  type MessageSource,
} from "@/lib/navigation/record-links";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { useOpeningUnread } from "@/queries/messaging/unread/read-state";
import type { useConversationTarget } from "@/queries/messaging/use-conversation-target";
import { cn } from "cn";
import { Globe, Hash, Link2, Settings, UserPlus, Users } from "lucide-react";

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
  const { join } = useConversationManagement(organizationId);
  const { subject } = conversation;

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

  const dialog = useStateDialog<
    { kind: "addMembers" } | { kind: "removeMember"; member: HeaderMember }
  >();
  const addingMembers = dialog.value?.kind === "addMembers";
  const wide = useMinWidth("md");
  const [panel, setPanel] = useState<"members" | "organizations" | "links">();
  const opening = useOpeningUnread(
    organizationId,
    conversation.id,
    messageId && !turnId ? target.data?.root.id : undefined,
  );
  const openingPosition = usePreference(preferences.conversationOpening);
  const aroundMessageId =
    target.data?.root.id ??
    (!messageId && openingPosition === "unread" ? (opening.messageId ?? undefined) : undefined);
  const readReady = opening.ready && (!messageId || !!target.data);
  const {
    messages,
    rows: timeline,
    resource,
    history,
    onLatestVisibleChange,
  } = useMessageStream({
    organizationId,
    conversationId: conversation.id,
    aroundMessageId,
    readReady,
  });
  const positionReady = readReady && !messages.isPlaceholderData;
  const unavailable = resource.status === "unavailable";
  const blocked = unavailable || resource.status === "error";
  const title = unavailable ? "Conversation unavailable" : conversationName(conversation);
  const channel =
    conversation.kind === "channel"
      ? { organizationId, conversationId: conversation.id, count: conversation.memberCount }
      : undefined;
  const people = {
    channel,
    members: conversation.members,
    organizations: conversation.organizations,
    memberRemoval: (member: HeaderMember) =>
      canRemoveMember(conversation, userId, member)
        ? {
            label: `Remove ${member.name}`,
            onRemove: () => dialog.open({ kind: "removeMember", member }),
          }
        : undefined,
  };
  const canAddMembers = conversation.canManage || canManageOwnAgents(conversation);
  const direct = conversation.kind === "dm" || conversation.kind === "agent_dm";
  const agent =
    conversation.kind === "agent_dm"
      ? conversation.members.find(
          (member) => member.type === "agent" && member.ownerUserId === userId,
        )
      : undefined;
  // Below md, secondary people controls move into the More menu so the name has room.
  const compact = !wide && !subject;
  const count = channel?.count ?? conversation.members.length;
  const closePanel = (open: boolean) => !open && setPanel(undefined);

  const addMembersButton = (
    <IconAction
      label="Add people and agents"
      onClick={(event) =>
        addingMembers ? dialog.close() : dialog.open({ kind: "addMembers" }, event.currentTarget)
      }
      aria-expanded={addingMembers}
    >
      <UserPlus />
    </IconAction>
  );

  const actions = (
    <>
      {conversation.joined && ["channel", "dm", "group"].includes(conversation.kind) && (
        <ChannelMeetingAction organizationId={organizationId} conversation={conversation} />
      )}
      <ConversationPeopleSheets
        {...people}
        panel={panel}
        onOpenChange={closePanel}
        onInvite={
          canAddMembers
            ? () => {
                setPanel(undefined);
                dialog.open({ kind: "addMembers" });
              }
            : undefined
        }
      />
      <ConversationLinksSheet
        conversationId={conversation.id}
        onMessage={(id) => navigateConversation({ messageId: id })}
        open={panel === "links"}
        onOpenChange={closePanel}
      />
      {!subject && agent?.agentId && (
        <IconAction
          label="Agent settings"
          touchTarget="coarse-square"
          onClick={() =>
            void navigate(
              (agent.provider ? assistantLink : agentLink)(organizationId, agent.agentId!, {
                settings: "overview",
              }),
            )
          }
        >
          <Settings />
        </IconAction>
      )}
      {!subject && (
        <ConversationActions
          conversation={conversation}
          onRemoved={() => navigate({ to: "/messages", search: { workspaceId: organizationId } })}
          leading={
            <>
              {compact && count > 0 && !direct && (
                <DropdownMenuItem onSelect={() => setPanel("members")}>
                  <Users />
                  Members{" "}
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                    {count}
                  </span>
                </DropdownMenuItem>
              )}
              {compact && canAddMembers && direct && (
                <DropdownMenuItem onSelect={() => dialog.open({ kind: "addMembers" })}>
                  <UserPlus />
                  Add people and agents
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setPanel("links")}>
                <Link2 />
                Shared links
              </DropdownMenuItem>
              {compact && conversation.organizations.length > 1 && (
                <DropdownMenuItem onSelect={() => setPanel("organizations")}>
                  <Globe />
                  Organizations
                </DropdownMenuItem>
              )}
            </>
          }
        />
      )}
    </>
  );

  let paneHeader = header;
  if (header === undefined) {
    const heading = { title, viewerId: userId, visibility: unavailable ? undefined : conversation };
    if (blocked) paneHeader = <ConversationHeader {...heading} />;
    else if (subject) {
      const agentMembers = conversation.members.filter((member) => member.type === "agent");
      paneHeader = (
        <>
          <PageHeader
            variant="pane"
            title={<DiscussionSubjectLink subject={subject} />}
            icon={<DiscussionSubjectIcon subject={subject} />}
            actions={
              <>
                {agentMembers.length > 0 && <MembersButton {...people} members={agentMembers} />}
                {canManageOwnAgents(conversation) && addMembersButton}
                {actions}
              </>
            }
          />
          <DiscussionOrigin subject={subject} />
        </>
      );
    } else
      paneHeader = (
        <>
          <ConversationHeader
            {...heading}
            {...people}
            addMembers={canAddMembers && addMembersButton}
            onInvite={
              canAddMembers ? (trigger) => dialog.open({ kind: "addMembers" }, trigger) : undefined
            }
            actions={actions}
          />
          {source && <ConversationSource source={source} />}
        </>
      );
  }

  let emptyTitle = `Your conversation with ${title}`;
  if (subject) emptyTitle = `${recordTypes[subject.entityType].label} discussion`;
  else if (conversation.kind === "channel")
    emptyTitle = `Welcome to ${conversationLabel({ kind: "channel", private: conversation.private, name: title })}`;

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
        firstUnreadMessageId={opening.messageId}
        unreadReplies={opening.unreadReplies}
        positionReady={positionReady}
        onLatestVisibleChange={onLatestVisibleChange}
        openingPosition={openingPosition}
        messages={timeline}
        linkedMessageId={messageId}
        highlightedMessageId={highlightedMessageId}
        activeThreadId={activeThreadId}
        header={
          timeline.length === 0 && (
            <div className="px-4 wrap-anywhere">
              <ContentNotice title={emptyTitle} />
            </div>
          )
        }
        conversationId={conversation.id}
        history={history}
        canPost={conversation.canPost}
        canMoveThreads={!conversation.partner && conversation.canPost}
        onThread={(id) => navigateConversation({ messageId: id })}
      />
    );

  const composer = (
    <>
      {!subject && canJoin(conversation) && (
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
          label={
            conversation.kind === "agent_dm"
              ? `Start a new topic with ${conversationTextLabel(conversation)}`
              : `Message ${conversationTextLabel(conversation)}`
          }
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

  const view = subject ? "discussion" : "open";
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
            <PageBody variant="pane" header={paneHeader} footer={blocked ? undefined : composer}>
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
        {addingMembers && (
          <AddMembersDialog
            conversation={conversation}
            onClose={dialog.close}
            onRestoreFocus={dialog.restoreFocus}
          />
        )}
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
