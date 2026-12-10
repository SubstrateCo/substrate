import type { StartableConversationKind } from "@substrate/contracts/messaging/input";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";
import type { PickerAgent, PickerPerson } from "@substrate/contracts/people/picker";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";

import { PaneState } from "../../feedback/states/pane-state";
import { ConversationPane } from "../conversations/conversation-pane";
import { ConversationSidebar } from "../conversations/sidebar/conversation-sidebar";
import { focusConversationSidebar } from "../conversations/sidebar/conversation-sidebar-focus";
import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { PageContent, PageLayout, SidebarNav } from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import {
  ChannelCreateActions,
  DirectMessageCreateMenu,
} from "@/components/messaging/conversations/create/conversation-create-menu";
import { CreateConversationDialog } from "@/components/messaging/conversations/create/create-conversation-dialog";
import { ConversationHeader } from "@/components/messaging/conversations/header/conversation-header";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { withUnreadCounts } from "@/components/messaging/workspace/sidebar-unread";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { useSidebarOrganizer } from "@/components/messaging/workspace/use-sidebar-organizer";
import { Button } from "@/components/ui/button";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { useRestoreSelection } from "@/components/workspace/use-restore-selection";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { lastViewed, preferences, usePreference } from "@/lib/device-preferences";
import type { Conversation } from "@/lib/messaging/conversations";
import { shownInSidebar } from "@/lib/messaging/hidden-conversations";
import { recentConversations, visitConversation } from "@/lib/messaging/recent-conversations";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { connectionOptions } from "@/queries/connections/options";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { unreadCountsOptions } from "@/queries/messaging/unread/read-state";
import { Globe, MessageCircle, Unlink } from "lucide-react";
import { toast } from "sonner";

type DirectMessageTarget =
  | { kind: "person"; person: PickerPerson }
  | { kind: "agent"; agent: PickerAgent };

export function MessagingWorkspace({
  conversationId,
  messageId,
  messageView,
  turnId,
  source,
  sheet,
}: {
  conversationId?: string;
  messageId?: string;
  messageView?: "auto";
  turnId?: string;
  source?: MessageSource;
  sheet?: boolean;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const [listState, setListState] = useState<"active" | "archived">("active");
  const conversations = useQuery(conversationsQueryOptions(organizationId, undefined, listState));
  const listed =
    !conversationId || !!conversations.data?.some((item) => item.id === conversationId);
  const selection = useQuery({
    ...conversationsQueryOptions(organizationId, conversationId),
    enabled: !!conversationId && conversations.isSuccess && !listed,
  });
  const selecting = !listed && (conversations.isPending || selection.isPending);
  const unread = useQuery(unreadCountsOptions(organizationId));
  const lastConversationId = usePreference(
    preferences.lastConversation({ userId, organizationId }),
  );
  const visitedIds = usePreference(preferences.recentConversations({ userId, organizationId }));
  const isMobile = useMediaQuery("(max-width: 767px)");
  // Only the new message menu shows these, so they load when it opens.
  const [messageMenuOpen, setMessageMenuOpen] = useState(false);
  const {
    people,
    agents,
    loading: targetsLoading,
  } = useDirectMessageTargets(organizationId, userId, messageMenuOpen);
  const navigate = useNavigate({ from: "/messages" });
  const dismiss = usePanelReturn();
  // A phone opened on Messages without a conversation starts at the list, like other chat apps.
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !conversationId && window.matchMedia("(max-width: 767px)").matches,
  );
  // Keep the list visible until navigation commits, so the phone slide captures it.
  const [shownConversationId, setShownConversationId] = useState(conversationId);
  if (shownConversationId !== conversationId) {
    setShownConversationId(conversationId);
    if (window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(!conversationId);
  }
  const open = (id: string) => {
    void navigate({
      to: "/messages",
      search: { workspaceId: organizationId, conversationId: id },
    });
    if (!isMobile) setSidebarOpen(false);
  };
  const directMessage = useDirectMessage(organizationId);
  const messageTarget = (target: DirectMessageTarget) => {
    if (directMessage.isPending) return;
    directMessage.mutate(
      target.kind === "agent" ? { agentIds: [target.agent.id] } : { emails: [target.person.email] },
      {
        onSuccess: ({ id }) => open(id),
        onError: (error) =>
          toast.error(actionErrorMessage(error, "We couldn’t open this conversation. Try again.")),
      },
    );
  };
  const resource = resourceState(conversations);
  const visibleConversations = resource.data ?? [];
  const sidebarConversations = withUnreadCounts(
    visibleConversations.filter(
      (conversation) =>
        (listState === "archived" || conversation.joined) && conversation.kind !== "discussion",
    ),
    unread.error ? undefined : unread.data,
  ).filter((conversation) => shownInSidebar(conversation, conversationId));
  const sidebarIds = sidebarConversations.map((conversation) => conversation.id);
  const restoredId = lastViewed(lastConversationId, sidebarIds);
  const restored = isMobile
    ? undefined
    : sidebarConversations.find((conversation) => conversation.id === restoredId);
  const selected = conversationId
    ? (listed ? visibleConversations : (selection.data ?? [])).find(
        (conversation) => conversation.id === conversationId,
      )
    : restored;
  useRestoreSelection("/messages", conversationId ? undefined : selected?.id);
  // Only a sidebar conversation is reopened, so a linked record discussion is not remembered.
  const sidebarSelectedId =
    conversationId && sidebarIds.includes(conversationId) ? conversationId : undefined;
  useEffect(() => {
    if (sidebarSelectedId && !(isMobile && sidebarOpen)) {
      preferences.lastConversation({ userId, organizationId }).write(sidebarSelectedId);
      const history = preferences.recentConversations({ userId, organizationId });
      history.write(visitConversation(history.read(), sidebarSelectedId));
    }
  }, [isMobile, organizationId, sidebarOpen, sidebarSelectedId, userId]);
  const loading = conversations.isPending || selecting;
  const {
    value: creating,
    open: openCreate,
    close,
    restoreFocus,
  } = useStateDialog<{ kind: StartableConversationKind; section?: SidebarSection }>(
    focusConversationSidebar,
  );
  const create = (kind: StartableConversationKind) => openCreate({ kind });
  const state = resource.status;
  const [creatingFromHeader, setCreatingFromHeader] = useState(false);
  const createConversation = (kind: StartableConversationKind) => {
    setCreatingFromHeader(false);
    create(kind);
  };
  const sidebar = useSidebarOrganizer(organizationId, async (removedId) => {
    // Leaving or deleting the open conversation from its row also closes it, as the header does.
    if (removedId === selected?.id)
      await navigate({ to: "/messages", search: { workspaceId: organizationId } });
  });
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
          onCreate={() => {
            setCreatingFromHeader(true);
            create("channel");
          }}
          state={state}
          invitations={<SharingInbox organizationId={organizationId} />}
          loading={loading}
          conversations={sidebarConversations}
          recentConversations={
            isMobile ? recentConversations(sidebarConversations, visitedIds) : []
          }
          viewerId={userId}
          selectedId={selected?.id}
          onSelect={() => {
            if (!isMobile) setSidebarOpen(false);
          }}
          conversationLink={(id) => messageLink(organizationId, id)}
          organizer={sidebar.organizer}
          onCreateChannel={(section) => {
            setCreatingFromHeader(false);
            openCreate({ kind: "channel", section });
          }}
          renderSectionActions={(section) =>
            section === "channel" ? (
              <ChannelCreateActions onCreate={createConversation} />
            ) : (
              <DirectMessageCreateMenu
                people={people}
                agents={agents}
                onCreate={createConversation}
                onMessagePerson={(person) => messageTarget({ kind: "person", person })}
                onMessageAgent={(agent) => messageTarget({ kind: "agent", agent })}
                onOpenChange={setMessageMenuOpen}
                loading={targetsLoading}
              />
            )
          }
        />
        <PageContent>
          {state === "error" || state === "unavailable" ? (
            <PaneState
              label={
                state === "unavailable"
                  ? "Conversations unavailable"
                  : "Couldn’t load conversations"
              }
              description={
                state === "unavailable"
                  ? "Check that you still have access to this workspace."
                  : undefined
              }
              error={conversations.error}
              onRetry={state === "unavailable" ? undefined : () => void conversations.refetch()}
            />
          ) : (
            <WorkspaceSelection
              selected={selected}
              messageId={messageId}
              messageView={messageView}
              turnId={turnId}
              source={source}
              sheet={sheet}
              missing={!!conversationId && !selecting}
              loading={loading}
              onCreate={createConversation}
            />
          )}
        </PageContent>
      </PageLayout>
      {creating && (
        <CreateConversationDialog
          kind={creating.kind}
          section={creating.section}
          allowSection={creatingFromHeader}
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

function WorkspaceSelection({
  selected,
  messageId,
  messageView,
  turnId,
  source,
  sheet,
  missing,
  loading,
  onCreate,
}: {
  selected?: Conversation;
  messageId?: string;
  messageView?: "auto";
  turnId?: string;
  source?: MessageSource;
  sheet?: boolean;
  missing: boolean;
  loading: boolean;
  onCreate: (kind: StartableConversationKind) => void;
}) {
  if (selected) {
    const pane = (
      <ConversationPane
        key={selected.id}
        conversation={selected}
        messageId={messageId}
        messageView={messageView}
        turnId={turnId}
        source={source}
        sheet={sheet}
      />
    );
    // A record discussion needs the apps of its record.
    const apps = selected.subject ? recordTypes[selected.subject.entityType].apps : [];
    return apps.reduce<ReactNode>(
      (content, app) => <AppAvailability app={app}>{content}</AppAvailability>,
      pane,
    );
  }
  if (missing)
    return (
      <ContentNotice
        icon={Unlink}
        title="Conversation unavailable"
        description="It may have been deleted, or you may no longer have access. Check that you’re in the right workspace."
      />
    );
  if (loading)
    return (
      <section
        aria-label="Conversation"
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
      >
        <ConversationHeader title={<SkeletonText width="10rem" />} />
        <MessageLoading label="Loading your conversations" />
      </section>
    );
  return <WorkspaceEmpty onCreate={onCreate} />;
}

function WorkspaceEmpty({ onCreate }: { onCreate: (kind: StartableConversationKind) => void }) {
  const { openSearch } = useWorkspaceSearch();
  return (
    <ContentNotice
      icon={MessageCircle}
      title="Your conversations start here"
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => onCreate("channel")}>New channel</Button>
          <Button variant="outline" onClick={() => openSearch("channel")}>
            Browse channels
          </Button>
        </div>
      }
    />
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
    <SidebarNav
      label="Sharing invitations"
      groups={[{ label: `Invitations (${items.length})`, items }]}
    />
  );
}
