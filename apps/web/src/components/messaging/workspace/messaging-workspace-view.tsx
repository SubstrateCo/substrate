import type { StartableConversationKind } from "@substrate/contracts/messaging/input";

import type { LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { PaneState } from "../../feedback/states/pane-state";
import { ConversationSidebar } from "../conversations/sidebar/conversation-sidebar";
import { focusConversationSidebar } from "../conversations/sidebar/conversation-sidebar-focus";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { ConversationHeader } from "@/components/messaging/conversations/header/conversation-header";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import type { Conversation } from "@/lib/messaging/conversations";
import type { ResourceStatus } from "@/lib/resource-state";

export function MessagingWorkspace({
  conversations,
  recentConversations,
  viewerId,
  selectedId,
  sidebarOpen,
  onSidebarOpenChange,
  onSelect,
  conversationLink,
  renderSectionActions,
  renderCreate,
  loading = false,
  state,
  error,
  onRetry,
  renderContent,
  invitations,
}: {
  conversations: Conversation[];
  recentConversations: Conversation[];
  viewerId: string;
  selectedId?: string;
  sidebarOpen: boolean;
  onSidebarOpenChange: (open: boolean) => void;
  onSelect: (id: string) => void;
  conversationLink: (id: string) => LinkProps;
  renderSectionActions: (
    section: "channel" | "dm",
    onCreate: (kind: StartableConversationKind) => void,
  ) => ReactNode;
  renderCreate: (
    kind: StartableConversationKind,
    handlers: { onClose: () => void; onRestoreFocus: () => void },
  ) => ReactNode;
  loading?: boolean;
  state: ResourceStatus;
  error?: Error | null;
  onRetry: () => void;
  renderContent: (onCreate: (kind: StartableConversationKind) => void) => ReactNode;
  invitations?: ReactNode;
}) {
  const {
    value: creating,
    open: create,
    close,
    restoreFocus,
  } = useStateDialog<StartableConversationKind>(focusConversationSidebar);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageLayout
        id="messages"
        aria-label="Messages"
        mobileView={sidebarOpen ? "sidebar" : "content"}
        onMobileBack={() => onSidebarOpenChange(true)}
      >
        <ConversationSidebar
          state={state}
          invitations={invitations}
          loading={loading}
          conversations={conversations}
          recentConversations={recentConversations}
          viewerId={viewerId}
          selectedId={selectedId}
          onSelect={onSelect}
          conversationLink={conversationLink}
          renderSectionActions={(section) => renderSectionActions(section, create)}
        />
        <PageContent>
          <WorkspaceContent
            state={state}
            error={error}
            onRetry={onRetry}
            onCreate={create}
            renderContent={renderContent}
          />
        </PageContent>
      </PageLayout>
      {creating && renderCreate(creating, { onClose: close, onRestoreFocus: restoreFocus })}
    </div>
  );
}

function WorkspaceContent({
  state,
  error,
  onRetry,
  onCreate,
  renderContent,
}: {
  state: ResourceStatus;
  error?: Error | null;
  onRetry: () => void;
  onCreate: (kind: StartableConversationKind) => void;
  renderContent: (onCreate: (kind: StartableConversationKind) => void) => ReactNode;
}) {
  if (state === "error" || state === "unavailable")
    return (
      <PaneState
        label={
          state === "unavailable" ? "Conversations unavailable" : "Couldn’t load conversations"
        }
        description={
          state === "unavailable"
            ? "Check that you still have access to this workspace."
            : undefined
        }
        error={error}
        onRetry={state === "unavailable" ? undefined : onRetry}
      />
    );
  return (
    <>
      {state === "stale" && (
        <StaleNotice className="px-4 py-2" title="Conversations may be out of date." />
      )}
      {renderContent(onCreate)}
    </>
  );
}

export function WorkspaceLoading() {
  return (
    <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <ConversationHeader title={<SkeletonText width="10rem" />} />
      <MessageLoading label="Loading your conversations" />
    </section>
  );
}
