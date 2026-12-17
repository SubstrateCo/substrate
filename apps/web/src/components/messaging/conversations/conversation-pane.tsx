import { conversationName } from "@substrate/contracts/messaging/conversations";
import {
  canJoin,
  canManageOwnAgents,
  canRemoveMember,
} from "@substrate/contracts/messaging/permissions";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";

import { PaneState } from "../../feedback/states/pane-state";
import { Composer } from "../composer/composer";
import { MessageList } from "../messages/list/message-list";
import { useMessageHistory } from "../messages/use-message-history";
import { ConversationAside } from "../threads/thread-pane";
import { ConversationActions } from "./actions/conversation-actions";
import {
  ConversationRecordSheet,
  ConversationSource,
  DiscussionOrigin,
  DiscussionSubjectIcon,
  DiscussionSubjectLink,
} from "./conversation-source";
import {
  ConversationHeader,
  ConversationPeopleSheets,
  MembersButton,
  type HeaderMember,
} from "./header/conversation-header";
import { AddMembersDialog } from "./members/add-members-dialog";
import { RemoveMemberDialog } from "./members/remove-member-action";
import { AgentWorkMessages } from "@/components/agent-work/conversation/agent-work-slot";
import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { ConversationLinksSheet } from "@/components/links/conversation-links";
import { ChannelMeetingAction } from "@/components/meetings/conversation/channel-meeting-action";
import { JumpToLatest } from "@/components/messaging/messages/message-history";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-min-width";
import { preferences, usePreference } from "@/lib/device-preferences";
import {
  conversationLabel,
  conversationTextLabel,
  type Conversation,
} from "@/lib/messaging/conversations";
import { messageThreadId } from "@/lib/messaging/message-navigation";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { messageLocationOptions } from "@/queries/context/links";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { useConversationRead, useOpeningUnread } from "@/queries/messaging/unread/read-state";
import { useConversationTarget } from "@/queries/messaging/use-conversation-target";
import { Globe, Hash, Link2, UserPlus, Users } from "lucide-react";

export function ConversationPane({
  conversation,
  messageId,
  messageView,
  turnId,
  header,
  onNavigate,
  source,
  sheet = false,
}: {
  conversation: Conversation;
  messageId?: string;
  messageView?: "auto";
  turnId?: string;
  header?: ReactNode;
  onNavigate?: (target: { messageId?: string; turnId?: string }) => void;
  source?: MessageSource;
  sheet?: boolean;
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
  const { join } = useConversationManagement(organizationId);
  const { subject } = conversation;
  const target = useConversationTarget(organizationId, conversation.id, messageId);
  const threadMessageId = messageThreadId(messageId, messageView, target.data);
  const highlightedMessageId =
    messageView === "auto" || target.data?.message.threadId ? messageId : undefined;
  const location = useQuery(
    messageLocationOptions(organizationId, target.error ? messageId : undefined),
  );
  const relocatedConversationId =
    target.error &&
    !onNavigate &&
    !location.isFetching &&
    location.data?.conversationId !== conversation.id
      ? location.data?.conversationId
      : undefined;
  useEffect(() => {
    if (relocatedConversationId && messageId) {
      const link = messageLink(organizationId, relocatedConversationId, messageId);
      void navigate({
        ...link,
        search: { ...link.search, messageView },
        replace: true,
      });
    }
  }, [messageId, messageView, navigate, organizationId, relocatedConversationId]);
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
  const { messages, history } = useMessageHistory({
    organizationId,
    conversationId: conversation.id,
    aroundMessageId:
      target.data?.root.id ??
      (!messageId && openingPosition === "unread" ? (opening.messageId ?? undefined) : undefined),
  });
  const timeline = messages.data ?? [];
  const positionReady =
    opening.ready && !messages.isPlaceholderData && (!messageId || !!target.data);
  const [latestVisibleIn, setLatestVisibleIn] = useState<string>();
  const canMarkRead =
    positionReady && latestVisibleIn === conversation.id && !messages.error && !history.hasPrevious;
  useConversationRead(
    organizationId,
    conversation.id,
    canMarkRead ? timeline.at(-1)?.id : undefined,
  );
  const resource = resourceState(messages);
  const unavailable = resource.status === "unavailable";
  const blocked = unavailable || resource.status === "error";
  const view = subject ? "discussion" : "open";
  const title = unavailable ? "Conversation unavailable" : conversationName(conversation);
  const agentMembers = conversation.members.filter((member) => member.type === "agent");
  const channel =
    conversation.kind === "channel"
      ? { organizationId, conversationId: conversation.id, count: conversation.memberCount }
      : undefined;
  const memberRemoval = (member: HeaderMember) =>
    canRemoveMember(conversation, userId, member)
      ? {
          label: `Remove ${member.name}`,
          onRemove: () => dialog.open({ kind: "removeMember", member }),
        }
      : undefined;
  const addMembers = (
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
  const headerMembers = conversation.members;
  const count = channel?.count ?? headerMembers.length;
  const people = {
    channel,
    members: headerMembers,
    organizations: conversation.organizations,
    memberRemoval,
  };
  const canAddMembers = conversation.canManage || canManageOwnAgents(conversation);
  const direct = conversation.kind === "dm" || conversation.kind === "agent_dm";
  // Below md the conversation header keeps only the call and the More menu, so the name has room.
  const compact = !wide && !subject;
  const onLinkMessage = (id: string) => navigateConversation({ messageId: id });
  const menuItems = (
    <>
      {compact && count > 0 && !direct && (
        <DropdownMenuItem onSelect={() => setPanel("members")}>
          <Users />
          Members{" "}
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">{count}</span>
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
  );
  const closePanel = (open: boolean) => !open && setPanel(undefined);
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
        onMessage={onLinkMessage}
        open={panel === "links"}
        onOpenChange={closePanel}
      />
      {!subject && (
        <ConversationActions
          conversation={conversation}
          onRemoved={() => navigate({ to: "/messages", search: { workspaceId: organizationId } })}
          leading={menuItems}
        />
      )}
    </>
  );
  let paneHeader = header;
  if (header === undefined) {
    const heading = { title, viewerId: userId, visibility: unavailable ? undefined : conversation };
    if (blocked) paneHeader = <ConversationHeader {...heading} />;
    else if (subject)
      paneHeader = (
        <>
          <PageHeader
            variant="pane"
            title={<DiscussionSubjectLink subject={subject} />}
            icon={<DiscussionSubjectIcon subject={subject} />}
            actions={
              <>
                {agentMembers.length > 0 && <MembersButton {...people} members={agentMembers} />}
                {canManageOwnAgents(conversation) && addMembers}
                {actions}
              </>
            }
          />
          <DiscussionOrigin subject={subject} />
        </>
      );
    else
      paneHeader = (
        <>
          <ConversationHeader
            {...heading}
            {...people}
            addMembers={canAddMembers && addMembers}
            onInvite={
              canAddMembers ? (trigger) => dialog.open({ kind: "addMembers" }, trigger) : undefined
            }
            actions={actions}
          />
          {source && <ConversationSource source={source} />}
        </>
      );
  }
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
          label={`Message ${conversationTextLabel(conversation)}`}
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
        onLatestVisibleChange={(visible: boolean) =>
          setLatestVisibleIn(visible ? conversation.id : undefined)
        }
        openingPosition={openingPosition}
        messages={timeline}
        linkedMessageId={messageId}
        highlightedMessageId={highlightedMessageId}
        activeThreadId={
          !turnId && threadMessageId ? (target.data?.root.id ?? threadMessageId) : undefined
        }
        header={
          timeline.length === 0 && (
            <div className="px-4 wrap-anywhere">
              <ContentNotice title={emptyTitle} />
            </div>
          )
        }
        conversationId={conversation.id}
        olderPage={history.hasPrevious}
        sending={history.sending}
        canPost={conversation.canPost}
        canMoveThreads={!conversation.partner && conversation.canPost}
        older={history.older}
        newer={history.newer}
        footer={<JumpToLatest {...history} />}
        onThread={onLinkMessage}
      />
    );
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
          <PageContent
            variant="pane"
            scroll="content"
            role="region"
            aria-label={title}
            header={paneHeader}
            footer={blocked ? undefined : composer}
          >
            {messageContent}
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
                source={source}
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
