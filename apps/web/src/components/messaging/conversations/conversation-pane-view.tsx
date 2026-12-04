import { conversationName } from "@substrate/contracts/messaging/conversations";
import { canJoin, canManageOwnAgents } from "@substrate/contracts/messaging/permissions";

import type { ReactNode } from "react";

import { PaneState } from "../../feedback/states/pane-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import {
  ConversationHeader,
  DiscussionHeader,
} from "@/components/messaging/conversations/header/conversation-header";
import type { HeaderMember } from "@/components/messaging/conversations/header/conversation-header";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import type { Conversation } from "@/lib/messaging/conversations";
import type { ResourceStatus } from "@/lib/resource-state";

type ConversationPaneProps = {
  header?: ReactNode;
  actions?: ReactNode;
  leftNotice?: ReactNode;
  renderMemberAction?: (member: HeaderMember) => ReactNode;
  /** A record discussion's record: its icon and a link that opens it. */
  subject?: { icon: ReactNode; link: ReactNode };
  source?: ReactNode;
  sheet?: ReactNode;
  conversation: Conversation | null;
  viewerId?: string;
  state: ResourceStatus;
  error?: Error | null;
  onRetry: () => void;
  addMembers?: ReactNode;
  messages: ReactNode;
  composer: ReactNode;
  thread?: ReactNode;
};

export function ConversationPane(props: ConversationPaneProps) {
  const { conversation, state, subject } = props;
  if (state === "error" || state === "unavailable" || !conversation)
    return <BlockedConversationPane {...props} />;
  if (subject) return <DiscussionPane {...props} conversation={conversation} subject={subject} />;
  return <OpenConversationPane {...props} conversation={conversation} />;
}

function BlockedConversationPane({
  conversation,
  viewerId,
  state,
  error,
  onRetry,
  header,
}: ConversationPaneProps) {
  const title = conversation ? conversationName(conversation) : "Conversation unavailable";
  const unavailable = state === "unavailable";
  return (
    <ConversationPaneLayout
      title={title}
      header={header}
      defaultHeader={
        <ConversationHeader
          title={title}
          visibility={conversation ?? undefined}
          viewerId={viewerId}
        />
      }
    >
      <PaneState
        label={unavailable ? "Conversation unavailable" : "Couldn’t load messages"}
        description={
          unavailable ? "This conversation was removed or you no longer have access." : undefined
        }
        error={error}
        onRetry={unavailable ? undefined : onRetry}
      />
    </ConversationPaneLayout>
  );
}

function DiscussionPane({
  conversation,
  subject,
  header,
  addMembers,
  renderMemberAction,
  ...props
}: ConversationPaneProps & {
  conversation: Conversation;
  subject: NonNullable<ConversationPaneProps["subject"]>;
}) {
  return (
    <ConversationPaneLayout
      title={conversationName(conversation)}
      header={header}
      defaultHeader={
        <DiscussionHeader
          icon={subject.icon}
          link={subject.link}
          members={conversation.members.filter((member) => member.type === "agent")}
          organizations={conversation.organizations}
          renderMemberAction={renderMemberAction}
          addMembers={canManageOwnAgents(conversation) && addMembers}
          actions={props.actions}
        />
      }
      composer={props.composer}
      thread={props.thread}
      sheet={props.sheet}
    >
      <PaneMessages {...props} />
    </ConversationPaneLayout>
  );
}

function OpenConversationPane({
  conversation,
  viewerId,
  header,
  renderMemberAction,
  addMembers,
  actions,
  leftNotice,
  source,
  ...props
}: ConversationPaneProps & { conversation: Conversation }) {
  const title = conversationName(conversation);
  const canAddMembers = conversation.canManage || canManageOwnAgents(conversation);
  return (
    <ConversationPaneLayout
      title={title}
      header={header}
      defaultHeader={
        <>
          <ConversationHeader
            title={title}
            visibility={conversation}
            viewerId={viewerId}
            members={conversation.members}
            renderMemberAction={renderMemberAction}
            organizations={conversation.organizations}
            addMembers={canAddMembers && addMembers}
            actions={actions}
          />
          {source}
        </>
      }
      composer={
        <>
          {canJoin(conversation) && leftNotice}
          {props.composer}
        </>
      }
      thread={props.thread}
      sheet={props.sheet}
    >
      <PaneMessages {...props} />
    </ConversationPaneLayout>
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

function PaneMessages({ state, messages }: Pick<ConversationPaneProps, "state" | "messages">) {
  if (state === "loading") return <MessageLoading label="Loading messages" />;
  return (
    <>
      {state === "stale" && (
        <StaleNotice className="px-4 py-2" title="Messages may be out of date." />
      )}
      {messages}
    </>
  );
}
