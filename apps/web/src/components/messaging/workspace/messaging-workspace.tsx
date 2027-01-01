import type { StartableConversationKind } from "@substrate/contracts/messaging/input";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";
import { recordTypes } from "@substrate/contracts/records";
import type { RecordArchiveView } from "@substrate/contracts/workspace";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";

import { ConversationPane } from "../conversations/conversation-pane";
import { ConversationSidebar } from "../conversations/sidebar/conversation-sidebar";
import { focusConversationSidebar } from "../conversations/sidebar/sidebar-groups";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PaneState } from "@/components/feedback/states/pane-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { PageContent, PageLayout, PageSidebarNav } from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { DirectMessageCreateMenu } from "@/components/messaging/conversations/create/conversation-create-menu";
import { CreateConversationDialog } from "@/components/messaging/conversations/create/create-conversation-dialog";
import { ConversationHeader } from "@/components/messaging/conversations/header/conversation-header";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { withUnreadCounts } from "@/components/messaging/workspace/sidebar-unread";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { useSidebarOrganizer } from "@/components/messaging/workspace/use-sidebar-organizer";
import { useWorkspaceSearch } from "@/components/search/workspace-search-request";
import { Button } from "@/components/ui/button";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { RestoreSelection } from "@/components/workspace/restore-selection";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { lastViewed, preferences, usePreference } from "@/lib/device-preferences";
import { shownInSidebar } from "@/lib/messaging/hidden-conversations";
import { visitConversation } from "@/lib/messaging/recent-conversations";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { connectionOptions } from "@/queries/connections";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { unreadCountsOptions } from "@/queries/messaging/unread/read-state";
import { Globe, MessageCircle, Plus, Unlink } from "lucide-react";

function useConversationSelection(
  conversationId: string | undefined,
  isMobile: boolean,
  sidebarOpen: boolean,
) {
  const { organizationId, userId } = useWorkspaceScope();
  const [listState, setListState] = useState<RecordArchiveView>("active");
  const conversations = useQuery(conversationsQueryOptions(organizationId, undefined, listState));
  const resource = resourceState(conversations);
  const visibleConversations = resource.data ?? [];
  const listed = !conversationId || conversations.data?.some((item) => item.id === conversationId);
  const selection = useQuery({
    ...conversationsQueryOptions(organizationId, conversationId),
    enabled: !!conversationId && conversations.isSuccess && !listed,
  });
  const unread = useQuery(unreadCountsOptions(organizationId));
  const lastConversationId = usePreference(
    preferences.lastConversation({ userId, organizationId }),
  );
  const sidebarConversations = withUnreadCounts(
    visibleConversations.filter(
      (c) => (listState === "archived" || c.joined) && c.kind !== "discussion",
    ),
    unread.error ? undefined : unread.data,
  ).filter((c) => shownInSidebar(c, conversationId));
  const sidebarIds = sidebarConversations.map((c) => c.id);
  const sidebarSelectedId =
    conversationId && sidebarIds.includes(conversationId) ? conversationId : undefined;
  useEffect(() => {
    if (!sidebarSelectedId || (isMobile && sidebarOpen)) return;
    preferences.lastConversation({ userId, organizationId }).write(sidebarSelectedId);
    const history = preferences.recentConversations({ userId, organizationId });
    history.write(visitConversation(history.read(), sidebarSelectedId));
  }, [isMobile, organizationId, sidebarOpen, sidebarSelectedId, userId]);

  let selected;
  if (conversationId)
    selected = (listed ? visibleConversations : selection.data)?.find(
      (c) => c.id === conversationId,
    );
  else if (!isMobile) {
    const restoredId = lastViewed(lastConversationId, sidebarIds);
    selected = sidebarConversations.find((c) => c.id === restoredId);
  }
  return {
    conversations,
    listState,
    setListState,
    selected,
    sidebarConversations,
    state: resource.status,
    loading: conversations.isPending || (!listed && selection.isPending),
  };
}

export function MessagingWorkspace({
  conversationId,
  ...paneProps
}: {
  conversationId?: string;
  messageId?: string;
  messageView?: "auto";
  turnId?: string;
  source?: MessageSource;
  sheet?: boolean;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const { openSearch } = useWorkspaceSearch();
  const isMobile = !useMinWidth("md");
  const [messageMenuOpen, setMessageMenuOpen] = useState(false);
  const {
    people,
    agents,
    loading: targetsLoading,
  } = useDirectMessageTargets(organizationId, userId, messageMenuOpen);
  const navigate = useNavigate({ from: "/messages" });
  const dismiss = usePanelReturn();
  const [sidebarOpen, setSidebarOpen] = useState(() => !conversationId && isMobile);
  const [shownConversationId, setShownConversationId] = useState(conversationId);
  if (shownConversationId !== conversationId) {
    setShownConversationId(conversationId);
    if (isMobile) setSidebarOpen(!conversationId);
  }
  const open = (id: string) => {
    void navigate({ to: "/messages", search: { workspaceId: organizationId, conversationId: id } });
    if (!isMobile) setSidebarOpen(false);
  };
  const directMessage = useDirectMessage(organizationId, {
    errorMessage: "We couldn’t open this conversation. Try again.",
  });
  const startDm = (input: { emails: string[] } | { agentIds: string[] }) => {
    if (directMessage.isPending) return;
    directMessage.mutate(input, { onSuccess: ({ id }) => open(id) });
  };

  const { conversations, listState, setListState, selected, sidebarConversations, state, loading } =
    useConversationSelection(conversationId, isMobile, sidebarOpen);
  const {
    value: creating,
    open: openCreate,
    close,
    restoreFocus,
  } = useStateDialog<{
    kind: StartableConversationKind;
    section?: SidebarSection;
    allowSection?: boolean;
  }>(focusConversationSidebar);
  const sidebar = useSidebarOrganizer(organizationId, async (removedId) => {
    if (removedId === selected?.id)
      await navigate({ to: "/messages", search: { workspaceId: organizationId } });
  });

  let content: ReactNode;
  if (state === "error" || state === "unavailable")
    content = (
      <PaneState
        label={
          state === "unavailable" ? "Conversations unavailable" : "Couldn’t load conversations"
        }
        description={
          state === "unavailable"
            ? "Check that you still have access to this workspace."
            : undefined
        }
        error={conversations.error}
        onRetry={state === "unavailable" ? undefined : () => void conversations.refetch()}
      />
    );
  else if (selected) {
    const pane = <ConversationPane key={selected.id} conversation={selected} {...paneProps} />;
    const apps = selected.subject ? recordTypes[selected.subject.entityType].apps : [];
    content = apps.reduce<ReactNode>(
      (node, app) => <AppAvailability app={app}>{node}</AppAvailability>,
      pane,
    );
  } else if (conversationId && !loading)
    content = (
      <ContentNotice
        icon={Unlink}
        title="Conversation unavailable"
        description="It may have been deleted, or you may no longer have access. Check that you’re in the right workspace."
      />
    );
  else if (loading)
    content = (
      <section
        aria-label="Conversation"
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
      >
        <ConversationHeader title={<SkeletonText width="10rem" />} />
        <MessageLoading label="Loading your conversations" />
      </section>
    );
  else
    content = (
      <ContentNotice
        icon={MessageCircle}
        title="Your conversations start here"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              size={isMobile ? "icon-sm" : "default"}
              aria-label="New channel"
              onClick={() => openCreate({ kind: "channel" })}
            >
              {isMobile ? <Plus aria-hidden="true" /> : "New channel"}
            </Button>
            <Button variant="outline" onClick={() => openSearch("channel")}>
              Browse channels
            </Button>
          </div>
        }
      />
    );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageLayout
        id="messages"
        aria-label="Messages"
        mobileNavigation
        mobileView={sidebarOpen ? "sidebar" : "content"}
        onMobileBack={() =>
          dismiss({ conversationId: undefined, messageId: undefined, turnId: undefined })
        }
      >
        <ConversationSidebar
          archived={listState === "archived"}
          onShowArchived={() => setListState("archived")}
          onBackToMessages={() => setListState("active")}
          onCreate={() => openCreate({ kind: "channel", allowSection: true })}
          state={state}
          invitations={<SharingInbox organizationId={organizationId} />}
          loading={loading}
          conversations={sidebarConversations}
          viewerId={userId}
          selectedId={selected?.id}
          onSelect={() => {
            if (!isMobile) setSidebarOpen(false);
          }}
          conversationLink={(id) => messageLink(organizationId, id)}
          organizer={sidebar.organizer}
          onCreateChannel={(section) => openCreate({ kind: "channel", section })}
          renderSectionActions={(section) =>
            section === "channel" ? null : (
              <DirectMessageCreateMenu
                onNewChannel={
                  isMobile ? () => openCreate({ kind: "channel", allowSection: true }) : undefined
                }
                people={people}
                agents={agents}
                onCreate={(kind) => openCreate({ kind })}
                onMessagePerson={(person) => startDm({ emails: [person.email] })}
                onMessageAgent={(agent) => startDm({ agentIds: [agent.id] })}
                onOpenChange={setMessageMenuOpen}
                loading={targetsLoading}
              />
            )
          }
        />
        <PageContent>{content}</PageContent>
      </PageLayout>
      {!conversationId && selected && !creating && (
        <RestoreSelection to="/messages" id={selected.id} />
      )}
      {creating && (
        <CreateConversationDialog
          {...creating}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onCreated={(id) => {
            open(id);
            close();
          }}
        />
      )}
      {sidebar.dialogs}
    </div>
  );
}

function SharingInbox({ organizationId }: { organizationId: string }) {
  const connections = useQuery(connectionOptions(organizationId));
  if (connections.error)
    return (
      <ErrorState
        variant="inline"
        title="Couldn’t load invitations"
        onRetry={() => void connections.refetch()}
      />
    );
  const items = (connections.data?.invitations ?? [])
    .filter((invite) => invite.incoming)
    .map((invite) => ({
      key: invite.id,
      label: `Connect ${invite.organizationName}`,
      icon: Globe,
      link: { to: "/accept-sharing/$invitationId" as const, params: { invitationId: invite.id } },
    }));
  if (!items.length) return null;
  return (
    <PageSidebarNav
      label="Sharing invitations"
      groups={[{ label: `Invitations (${items.length})`, items }]}
    />
  );
}
