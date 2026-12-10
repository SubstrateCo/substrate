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
  MembersButton,
  MembersSheet,
  OrganizationsSheet,
  type HeaderMember,
} from "./header/conversation-header";
import { AddMembersDialog } from "./members/add-members-dialog";
import { RemoveMemberDialog } from "./members/remove-member-action";
import {
  AgentWorkMessages,
  AgentWorkNotice,
} from "@/components/agent-work/conversation/agent-work-slot";
import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { AgentWorkFooter } from "@/components/agent-work/conversation/header-activity";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { ConversationLinksSheet } from "@/components/links/conversation-links";
import { ChannelMeetingAction } from "@/components/meetings/conversation/channel-meeting-action";
import { JumpToLatest } from "@/components/messaging/messages/message-history";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import {
  conversationLabel,
  conversationTextLabel,
  type Conversation,
} from "@/lib/messaging/conversations";
import { messageThreadId } from "@/lib/messaging/message-navigation";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { messageLocationOptions, messageTargetOptions } from "@/queries/context/links";
import { useConversationMembers } from "@/queries/messaging/conversations/conversations";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { useConversationRead, useOpeningUnread } from "@/queries/messaging/unread/read-state";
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
  const target = useQuery(messageTargetOptions(organizationId, conversation.id, messageId));
  const threadMessageId = messageThreadId(messageId, messageView, target.data);
  // A link names the channel a thread was in when the link was copied. Find where it is now.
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
  // A redirect must not restart when query results or router state re-render the pane.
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
  const wide = useMediaQuery("(min-width: 768px)");
  const [panel, setPanel] = useState<"members" | "organizations" | "links">();
  const { messages, history } = useMessageHistory({
    organizationId,
    conversationId: conversation.id,
    aroundMessageId: target.data?.root.id,
  });
  const timeline = messages.data ?? [];
  const opening = useOpeningUnread(
    organizationId,
    conversation.id,
    messageId && !turnId ? target.data?.root.id : undefined,
  );
  const [latestVisibleIn, setLatestVisibleIn] = useState<string>();
  const canMarkRead =
    opening.ready &&
    latestVisibleIn === conversation.id &&
    !messages.error &&
    !messages.isPlaceholderData &&
    !history.hasPrevious;
  useConversationRead(
    organizationId,
    conversation.id,
    canMarkRead ? timeline.at(-1)?.id : undefined,
  );
  const openingPosition = usePreference(preferences.conversationOpening);
  const resource = resourceState(messages);
  const unavailable = resource.status === "unavailable";
  const title = unavailable ? "Conversation unavailable" : conversationName(conversation);
  const agentMembers = conversation.members.filter((member) => member.type === "agent");
  const members = useConversationMembers(organizationId, conversation);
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
  const headerMembers = members ?? agentMembers;
  const canAddMembers = conversation.canManage || canManageOwnAgents(conversation);
  // Below md the conversation header keeps only the call and the More menu, so the name has room.
  const compact = !wide && !subject;
  const onLinkMessage = (id: string) => navigateConversation({ messageId: id });
  const menuItems = (
    <>
      {compact &&
        headerMembers.length > 0 &&
        conversation.kind !== "dm" &&
        conversation.kind !== "agent_dm" && (
          <DropdownMenuItem onSelect={() => setPanel("members")}>
            <Users />
            Members{" "}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {headerMembers.length}
            </span>
          </DropdownMenuItem>
        )}
      {compact && canAddMembers && ["dm", "agent_dm"].includes(conversation.kind) && (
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
      <MembersSheet
        open={panel === "members"}
        onOpenChange={closePanel}
        members={headerMembers}
        organizations={conversation.organizations}
        memberRemoval={memberRemoval}
        onInvite={
          canAddMembers
            ? () => {
                setPanel(undefined);
                dialog.open({ kind: "addMembers" });
              }
            : undefined
        }
      />
      <OrganizationsSheet
        open={panel === "organizations"}
        onOpenChange={closePanel}
        organizations={conversation.organizations}
        members={headerMembers}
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
  const composer = (
    <>
      <AgentWorkFooter threadId={null} notice={<AgentWorkNotice threadId={null} />} />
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
  if (target.error)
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
        positionReady={opening.ready}
        onLatestVisibleChange={(visible: boolean) =>
          setLatestVisibleIn(visible ? conversation.id : undefined)
        }
        openingPosition={openingPosition}
        messages={timeline}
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
        canMoveThreads={
          conversation.kind === "channel" && !conversation.partner && conversation.canPost
        }
        older={history.older}
        newer={history.newer}
        footer={<JumpToLatest {...history} />}
        onThread={(id) => navigateConversation({ messageId: id })}
      />
    );
  return (
    <ConversationAgentWork
      conversation={conversation}
      openThreadId={!turnId && threadMessageId ? (target.data?.root.id ?? threadMessageId) : null}
      onTranscript={(openTurnId) => navigateConversation({ messageId, turnId: openTurnId })}
    >
      <AgentWorkMessages
        messageIds={new Set(timeline.map((message) => message.id))}
        threadId={null}
      >
        {resource.status === "error" || unavailable ? (
          <ConversationPaneLayout
            key="blocked"
            title={title}
            header={header}
            defaultHeader={
              <ConversationHeader
                title={title}
                visibility={unavailable ? undefined : conversation}
                viewerId={userId}
              />
            }
          >
            <PaneState
              label={unavailable ? "Conversation unavailable" : "Couldn’t load messages"}
              description={
                unavailable
                  ? "This conversation was removed or you no longer have access."
                  : undefined
              }
              error={messages.error}
              onRetry={unavailable ? undefined : () => messages.refetch()}
            />
          </ConversationPaneLayout>
        ) : (
          <ConversationPaneLayout
            key={subject ? "discussion" : "open"}
            title={title}
            header={header}
            defaultHeader={
              subject ? (
                <>
                  <PageHeader
                    variant="pane"
                    title={<DiscussionSubjectLink subject={subject} />}
                    icon={<DiscussionSubjectIcon subject={subject} />}
                    actions={
                      <>
                        {agentMembers.length > 0 && (
                          <MembersButton
                            members={agentMembers}
                            organizations={conversation.organizations}
                            memberRemoval={memberRemoval}
                          />
                        )}
                        {canManageOwnAgents(conversation) && addMembers}
                        {actions}
                      </>
                    }
                  />
                  <DiscussionOrigin subject={subject} />
                </>
              ) : (
                <>
                  <ConversationHeader
                    title={title}
                    visibility={conversation}
                    viewerId={userId}
                    members={headerMembers}
                    memberRemoval={memberRemoval}
                    organizations={conversation.organizations}
                    addMembers={canAddMembers && addMembers}
                    onInvite={
                      canAddMembers
                        ? (trigger) => dialog.open({ kind: "addMembers" }, trigger)
                        : undefined
                    }
                    actions={actions}
                  />
                  {source && <ConversationSource source={source} />}
                </>
              )
            }
            composer={
              <>
                {!subject && canJoin(conversation) && (
                  <InlineNotice
                    icon={Hash}
                    className="mx-3 mb-1 w-auto"
                    error={
                      join.error &&
                      actionErrorMessage(join.error, "Couldn't join this channel. Try again.")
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
                    You’re not in this channel. Join it, or post a message, to add it to your
                    sidebar.
                  </InlineNotice>
                )}
                {composer}
              </>
            }
            thread={
              <ConversationAside
                conversation={conversation}
                messageId={threadMessageId}
                turnId={turnId}
                target={target}
                timeline={timeline}
                onTranscriptClose={() => dismiss({ turnId: undefined })}
                onThreadClose={() => dismiss({ messageId: undefined, turnId: undefined })}
              />
            }
            sheet={
              <ConversationRecordSheet
                conversation={conversation}
                source={source}
                open={sheet}
                onClose={() => dismiss({ sheet: undefined })}
              />
            }
          >
            {resource.status === "loading" ? (
              <MessageLoading label="Loading messages" />
            ) : (
              messageContent
            )}
          </ConversationPaneLayout>
        )}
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

function ConversationPaneLayout({
  title,
  header,
  defaultHeader,
  composer,
  thread,
  sheet,
  children,
}: {
  title: string;
  header: ReactNode | undefined;
  defaultHeader: ReactNode;
  composer?: ReactNode;
  thread?: ReactNode;
  sheet?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageLayout id="conversation" aria-label="Conversation">
      <PageContent
        variant="pane"
        scroll="content"
        role="region"
        aria-label={title}
        header={header === undefined ? defaultHeader : header}
        footer={composer}
      >
        {children}
      </PageContent>
      {thread}
      {sheet}
    </PageLayout>
  );
}
