import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";
import { recentConversations, sidebarGroups } from "@substrate/contracts/messaging/sidebar-rows";

import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { SharingRequestsSheet } from "../sharing/sharing-requests-sheet";
import { BrowseChannelsSheet } from "./browse-channels-sheet";
import { ConversationListView } from "./conversation-list-view";
import { ConversationRowActions } from "./conversation-row-actions";
import { CreateConversationForm } from "./create-conversation-form";
import { ManagedConversationsSheet } from "./managed-conversations-sheet";
import { NewConversationSheet, type NewConversationChoice } from "./new-conversation-sheet";
import { DeleteSectionSheet, SectionMenuSheet, SectionNameSheet } from "./sidebar-section-sheets";
import { usePullRefresh } from "@/components/agent-work/pull-refresh";
import { ReconnectingNotice } from "@/components/presence/reconnecting-notice";
import { haptic } from "@/components/ui/haptics";
import {
  browsableChannels,
  directPartner,
  sidebarConversations,
  type SidebarConversation,
} from "@/features/messaging/conversations/conversation-rules";
import { recipientEmails } from "@/features/messaging/conversations/recipients";
import { messagingKeys } from "@/features/messaging/keys";
import { messagingPreferences, usePreference } from "@/features/messaging/preferences";
import {
  useCreateConversation,
  useJoinChannel,
} from "@/features/messaging/queries/conversations/use-conversation-management";
import {
  useConversations,
  useOwnAgents,
  useUnreadCounts,
  useWorkspacePeople,
} from "@/features/messaging/queries/conversations/use-conversations";
import { useConversationAdminAccess } from "@/features/messaging/queries/conversations/use-managed-conversations";
import { useSharingInbox } from "@/features/messaging/queries/conversations/use-sharing";
import {
  useSidebarSectionActions,
  useSidebarSections,
} from "@/features/messaging/queries/conversations/use-sidebar";
import { usePrefetchHistory } from "@/features/messaging/queries/messages/use-messages";
import { useMessagingScope } from "@/features/messaging/scope";
import type { ConversationKind } from "@/features/messaging/types";
import { usePresence } from "@/features/presence/use-presence";
import { errorText } from "@/features/records/format";
import { captureToast } from "@/lib/toast";

type Panel =
  | { kind: "new" }
  | { kind: "create"; conversation: Exclude<ConversationKind, "agent_dm" | "discussion"> }
  | { kind: "browse" }
  | { kind: "manage" }
  | { kind: "invitations" }
  | { kind: "row"; conversation: SidebarConversation; filed: boolean }
  | { kind: "new-section"; conversation?: SidebarConversation }
  | { kind: "section-menu"; section: SidebarSection; index: number }
  | { kind: "rename-section"; section: SidebarSection }
  | { kind: "delete-section"; section: SidebarSection };

/** How many unread conversations at the top of the list read their first page ahead. */
const prefetchedUnread = 3;

export function ConversationList({
  organizationId,
  selectedId,
  onSelect,
  onClose,
}: {
  organizationId: string;
  selectedId?: string;
  onSelect: (conversationId: string) => void;
  onClose?: () => void;
}) {
  const scope = useMessagingScope(organizationId);
  const { userId } = scope;
  const client = useQueryClient();
  const conversations = useConversations(organizationId);
  const unread = useUnreadCounts(organizationId);
  const sections = useSidebarSections(organizationId);
  const sectionActions = useSidebarSectionActions(organizationId);
  const inbox = useSharingInbox(organizationId);
  const admin = useConversationAdminAccess(organizationId);
  const [panel, setPanel] = useState<Panel>();
  const people = useWorkspacePeople(organizationId);
  const agents = useOwnAgents(organizationId);
  const create = useCreateConversation(organizationId);
  const join = useJoinChannel(organizationId);
  const collapsed = usePreference(messagingPreferences.collapsedSections);
  const visited = usePreference(messagingPreferences.recentConversations(scope));
  const browsable = browsableChannels(conversations.data ?? []);
  const prefetch = usePrefetchHistory(organizationId);
  const refresh = usePullRefresh(() =>
    client
      .invalidateQueries({ queryKey: [...messagingKeys.all(scope), "conversations"] })
      .then(() => client.invalidateQueries({ queryKey: messagingKeys.unread(scope) })),
  );

  const rows = conversations.data
    ? sidebarConversations(conversations.data, unread.error ? [] : unread.data, selectedId)
    : undefined;
  const ownSections = sections.data ?? [];
  const groups = rows && sidebarGroups(rows, ownSections);
  const recent = rows ? recentConversations(rows, visited) : [];
  const partnerOf = (conversation: SidebarConversation) => {
    if (conversation.kind !== "dm") return undefined;
    const partner = directPartner(conversation, userId);
    return partner?.type === "human" ? partner.actorId : undefined;
  };
  const presence = usePresence((rows ?? []).map(partnerOf));

  // The conversations a person most likely opens next read their first page while the list
  // shows, so the drill-in places its first frame from the cache.
  const ahead = (groups ?? [])
    .flatMap((group) => group.items)
    .filter((row) => row.unreadCount > 0)
    .slice(0, prefetchedUnread)
    .map((row) => row.id)
    .join();
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    for (const id of ahead ? ahead.split(",") : []) {
      if (prefetched.current.has(id)) continue;
      prefetched.current.add(id);
      prefetch(id);
    }
  }, [ahead, prefetch]);

  const open = (id: string) => {
    setPanel(undefined);
    onSelect(id);
  };
  const choose = (choice: NewConversationChoice) => {
    if (choice.kind === "create")
      return setPanel({ kind: "create", conversation: choice.conversation });
    if (choice.kind === "browse") return setPanel({ kind: "browse" });
    create.mutate(
      choice.kind === "person"
        ? { kind: "dm", emails: [choice.person.email] }
        : { kind: "agent_dm", agentIds: [choice.agent.id] },
      { onSuccess: ({ id }) => open(id) },
    );
  };
  const failed = (fallback: string) => (error: Error) =>
    captureToast().error(errorText(error, fallback));
  const hide = (conversation: SidebarConversation) => {
    const feedback = captureToast();
    const setHidden = (hidden: boolean) =>
      sectionActions.hide.mutateAsync({ conversationId: conversation.id, hidden });
    setHidden(true).then(
      () =>
        feedback.success(`${conversationName(conversation)} hidden`, {
          description: "It comes back when someone sends a message.",
          action: {
            label: "Undo",
            onClick: () =>
              void setHidden(false).catch(failed("We couldn't show this conversation again.")),
          },
        }),
      failed("We couldn't hide this conversation. Try again."),
    );
  };
  const moveSection = (index: number, by: -1 | 1) => {
    const ids = ownSections.map((section) => section.id);
    [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    sectionActions.reorder.mutate(ids, {
      onError: failed("We couldn't reorder your sections. Try again."),
    });
  };
  const closeSectionSheet = () => {
    setPanel(undefined);
    sectionActions.create.reset();
    sectionActions.rename.reset();
    sectionActions.remove.reset();
  };

  return (
    <>
      <ConversationListView
        groups={groups}
        recent={recent}
        collapsed={collapsed}
        handlers={{
          viewerId: userId,
          selectedId,
          onSelect,
          onPreload: prefetch,
          onMenu: (conversation, filed) => setPanel({ kind: "row", conversation, filed }),
          presenceFor: (conversation) => {
            const actorId = partnerOf(conversation);
            return actorId ? (presence[actorId] ?? "unknown") : undefined;
          },
        }}
        loading={conversations.isPending}
        error={conversations.error}
        browsableCount={browsable.length}
        invitationCount={inbox.data?.length ?? 0}
        refreshControl={refresh}
        onToggle={(key, folded) => {
          haptic("selection");
          messagingPreferences.collapsedSections.write({ ...collapsed, [key]: folded });
        }}
        onSectionMenu={(section, index) => setPanel({ kind: "section-menu", section, index })}
        onNewSection={() => setPanel({ kind: "new-section" })}
        onRetry={() => void conversations.refetch()}
        onNew={() => {
          create.reset();
          setPanel({ kind: "new" });
        }}
        onBrowse={() => setPanel({ kind: "browse" })}
        onManage={admin.allowed ? () => setPanel({ kind: "manage" }) : undefined}
        onInvitations={() => setPanel({ kind: "invitations" })}
        onClose={onClose}
      />
      <ReconnectingNotice />
      {panel?.kind === "row" ? (
        <ConversationRowActions
          organizationId={organizationId}
          conversation={panel.conversation}
          viewerId={userId}
          sections={ownSections}
          sectionId={panel.filed ? (panel.conversation.sidebarSectionId ?? null) : null}
          onMove={(sectionId) =>
            sectionActions.move.mutate(
              { conversationId: panel.conversation.id, sectionId },
              { onError: failed("We couldn't move this conversation. Try again.") },
            )
          }
          onCreateSection={() =>
            setPanel({ kind: "new-section", conversation: panel.conversation })
          }
          onHide={() => hide(panel.conversation)}
          onClose={() => setPanel((current) => (current?.kind === "row" ? undefined : current))}
        />
      ) : null}
      {panel?.kind === "new-section" ? (
        <SectionNameSheet
          conversationName={panel.conversation && conversationName(panel.conversation)}
          pending={sectionActions.create.isPending}
          error={sectionActions.create.error}
          onClose={closeSectionSheet}
          onSave={(name) =>
            sectionActions.create.mutate(
              { name, conversationId: panel.conversation?.id },
              { onSuccess: closeSectionSheet },
            )
          }
        />
      ) : null}
      {panel?.kind === "section-menu" ? (
        <SectionMenuSheet
          section={panel.section}
          first={panel.index === 0}
          last={panel.index === ownSections.length - 1}
          onRename={() => setPanel({ kind: "rename-section", section: panel.section })}
          onDelete={() => setPanel({ kind: "delete-section", section: panel.section })}
          onMoveUp={() => moveSection(panel.index, -1)}
          onMoveDown={() => moveSection(panel.index, 1)}
          onClose={() =>
            setPanel((current) => (current?.kind === "section-menu" ? undefined : current))
          }
        />
      ) : null}
      {panel?.kind === "rename-section" ? (
        <SectionNameSheet
          name={panel.section.name}
          pending={sectionActions.rename.isPending}
          error={sectionActions.rename.error}
          onClose={closeSectionSheet}
          onSave={(name) =>
            sectionActions.rename.mutate(
              { sectionId: panel.section.id, name },
              { onSuccess: closeSectionSheet },
            )
          }
        />
      ) : null}
      {panel?.kind === "delete-section" ? (
        <DeleteSectionSheet
          name={panel.section.name}
          pending={sectionActions.remove.isPending}
          error={sectionActions.remove.error}
          onClose={closeSectionSheet}
          onConfirm={() =>
            sectionActions.remove.mutate(panel.section.id, { onSuccess: closeSectionSheet })
          }
        />
      ) : null}
      {panel?.kind === "new" ? (
        <NewConversationSheet
          people={people.data ?? []}
          agents={(agents.data ?? [])
            .filter((agent) => agent.enabled)
            .map(({ id, name, avatar }) => ({ id, name, avatar }))}
          pending={create.isPending}
          error={create.error ?? people.error}
          canBrowse={browsable.length > 0}
          onChoose={choose}
          onClose={() => setPanel(undefined)}
        />
      ) : null}
      {panel?.kind === "create" ? (
        <CreateConversationForm
          kind={panel.conversation}
          people={people.data ?? []}
          pending={create.isPending}
          error={create.error}
          onClose={() => setPanel(undefined)}
          onSubmit={({ name, recipients, isPrivate }) =>
            create.mutate(
              {
                kind: panel.conversation,
                name: name.trim() || undefined,
                private: isPrivate,
                emails: recipientEmails(recipients),
              },
              { onSuccess: ({ id }) => open(id) },
            )
          }
        />
      ) : null}
      {panel?.kind === "browse" ? (
        <BrowseChannelsSheet
          channels={browsable}
          joiningId={join.isPending ? join.variables : undefined}
          error={join.error}
          onOpen={open}
          onJoin={(id) => join.mutate(id, { onSuccess: () => open(id) })}
          onClose={() => setPanel(undefined)}
        />
      ) : null}
      {panel?.kind === "invitations" ? (
        <SharingRequestsSheet
          organizationId={organizationId}
          requests={inbox.data ?? []}
          onOpenConversation={open}
          onClose={() => setPanel(undefined)}
        />
      ) : null}
      {panel?.kind === "manage" && admin.allowed ? (
        <ManagedConversationsSheet
          organizationId={organizationId}
          onClose={() => setPanel(undefined)}
        />
      ) : null}
    </>
  );
}
