import type { StartableConversationKind } from "@substrate/contracts/messaging/input";
import type { PickerAgent, PickerPerson } from "@substrate/contracts/people/picker";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";

import { ConversationPane } from "../conversations/conversation-pane";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import {
  ChannelCreateActions,
  DirectMessageCreateMenu,
} from "@/components/messaging/conversations/conversation-create-menu";
import { CreateConversationDialog } from "@/components/messaging/conversations/create-conversation-dialog";
import { SharingInbox } from "@/components/messaging/sharing/sharing-inbox";
import {
  MessagingWorkspace as MessagingWorkspaceView,
  WorkspaceLoading,
} from "@/components/messaging/workspace/messaging-workspace-view";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { WorkspaceEmpty } from "@/components/messaging/workspace/workspace-empty";
import { AppAvailability } from "@/components/workspace/app-availability";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { lastViewed, preferences, usePreference } from "@/lib/device-preferences";
import type { Conversation } from "@/lib/messaging/conversations";
import { recentConversations, visitConversation } from "@/lib/messaging/recent-conversations";
import { messageLink, type MessageSource } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useDirectMessage } from "@/queries/messaging/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { unreadCountsOptions } from "@/queries/messaging/read-state";
import { Unlink } from "lucide-react";
import { toast } from "sonner";

type DirectMessageTarget =
  | { kind: "person"; person: PickerPerson }
  | { kind: "agent"; agent: PickerAgent };

export function MessagingWorkspace({
  conversationId,
  messageId,
  turnId,
  source,
  sheet,
}: {
  conversationId?: string;
  messageId?: string;
  turnId?: string;
  source?: MessageSource;
  sheet?: boolean;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const client = useQueryClient();
  const meetings = useMeetingWorkspace();
  const [creatingMeeting, setCreatingMeeting] = useState(false);
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const { listed, selection, selecting } = useUnlistedSelection(
    organizationId,
    conversations,
    conversationId,
  );
  const unread = useQuery(unreadCountsOptions(organizationId));
  const lastConversationId = usePreference(
    preferences.lastConversation({ userId, organizationId }),
  );
  const visitedIds = usePreference(preferences.recentConversations({ userId, organizationId }));
  const isMobile = useMediaQuery("(max-width: 767px)");
  const { people, agents } = useDirectMessageTargets(organizationId, userId);
  const navigate = useNavigate({ from: "/messages" });
  // A phone opened on Messages without a conversation starts at the list, like other chat apps.
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !conversationId && window.matchMedia("(max-width: 767px)").matches,
  );
  // Tapping Chat again inside a conversation leaves it, so the phone returns to the list.
  const [shownConversationId, setShownConversationId] = useState(conversationId);
  if (shownConversationId !== conversationId) {
    setShownConversationId(conversationId);
    if (shownConversationId && !conversationId && window.matchMedia("(max-width: 767px)").matches)
      setSidebarOpen(true);
  }
  const open = (id: string) => {
    void navigate({
      to: "/messages",
      search: { workspaceId: organizationId, conversationId: id },
    });
    setSidebarOpen(false);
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
  const sidebarConversations = visibleConversations
    .filter((conversation) => conversation.joined && conversation.kind !== "discussion")
    .map((conversation) => {
      const row = !unread.error
        ? unread.data?.find((item) => item.conversationId === conversation.id)
        : undefined;
      return {
        ...conversation,
        unreadCount: row?.unreadCount ?? 0,
        mentionCount: row?.mentionCount ?? 0,
      };
    });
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
  const selectedId = selected?.id;
  useEffect(() => {
    if (!conversationId && selectedId)
      void navigate({
        to: "/messages",
        search: (previous) => ({ ...previous, conversationId: selectedId }),
        replace: true,
        resetScroll: false,
      });
  }, [conversationId, navigate, selectedId]);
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
  return (
    <>
      <MessagingWorkspaceView
        viewerId={userId}
        invitations={<SharingInbox organizationId={organizationId} />}
        state={resource.status}
        conversations={sidebarConversations}
        recentConversations={isMobile ? recentConversations(sidebarConversations, visitedIds) : []}
        selectedId={selected?.id}
        sidebarOpen={sidebarOpen}
        onSidebarOpenChange={setSidebarOpen}
        conversationLink={(id) => messageLink(organizationId, id)}
        onSelect={() => setSidebarOpen(false)}
        loading={loading}
        error={conversations.error}
        onRetry={() => void conversations.refetch()}
        renderSectionActions={(section, onCreate) =>
          section === "channel" ? (
            <ChannelCreateActions onCreate={onCreate} onMeeting={() => setCreatingMeeting(true)} />
          ) : (
            <DirectMessageCreateMenu
              people={people}
              agents={agents}
              onCreate={onCreate}
              onMessagePerson={(person) => messageTarget({ kind: "person", person })}
              onMessageAgent={(agent) => messageTarget({ kind: "agent", agent })}
            />
          )
        }
        renderCreate={(kind, { onClose, onRestoreFocus }) => (
          <CreateConversationDialog
            kind={kind}
            onClose={onClose}
            onRestoreFocus={onRestoreFocus}
            onCreated={(id) => {
              open(id);
              onClose();
            }}
          />
        )}
        renderContent={(onCreate) => (
          <WorkspaceSelection
            selected={selected}
            messageId={messageId}
            turnId={turnId}
            source={source}
            sheet={sheet}
            missing={!!conversationId && !selecting}
            loading={loading}
            onCreate={onCreate}
          />
        )}
      />
      {creatingMeeting && (
        <CreateConversationDialog
          kind="channel"
          meeting
          onClose={() => setCreatingMeeting(false)}
          onCreated={(id) => {
            setCreatingMeeting(false);
            open(id);
            void client
              .query(conversationsQueryOptions(organizationId, id))
              .then((channels) => {
                const conversation = channels.find((item) => item.id === id);
                if (conversation) meetings?.openMeeting(organizationId, conversation);
              })
              .catch((failure) =>
                toast.error(
                  actionErrorMessage(
                    failure,
                    "The channel was created. Open it to join your meeting.",
                  ),
                ),
              );
          }}
        />
      )}
    </>
  );
}

function WorkspaceSelection({
  selected,
  messageId,
  turnId,
  source,
  sheet,
  missing,
  loading,
  onCreate,
}: {
  selected?: Conversation;
  messageId?: string;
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
  if (loading) return <WorkspaceLoading />;
  return <WorkspaceEmpty onCreate={onCreate} />;
}

function useUnlistedSelection(
  organizationId: string,
  conversations: { data?: { id: string }[]; isSuccess: boolean; isPending: boolean },
  conversationId?: string,
) {
  const listed =
    !conversationId || !!conversations.data?.some((item) => item.id === conversationId);
  const selection = useQuery({
    ...conversationsQueryOptions(organizationId, conversationId),
    enabled: !!conversationId && conversations.isSuccess && !listed,
  });
  const selecting = !listed && (conversations.isPending || selection.isPending);
  return { listed, selection, selecting };
}
