import type { AgentStatusView } from "@substrate/contracts/agent-work";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { useQuery } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";

import { memo, useCallback, type KeyboardEvent, type ReactNode } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { ConversationRowActions } from "./conversation-row-actions";
import { useMobileChatPosition } from "./mobile-chat-position";
import {
  conversationPresenceActor,
  sidebarGroups,
  sidebarId,
  type SidebarGroup,
} from "./sidebar-groups";
import { WorkIndicator } from "@/components/agent-work/work-ui";
import { AgentName } from "@/components/agents/agent-name";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { RowActions } from "@/components/layout/actions/row-actions";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { moveRovingFocus } from "@/components/layout/roving-focus";
import { rowTitleVariants } from "@/components/layout/row-state";
import { IntentLink } from "@/components/links/intent-link";
import { SidebarCallPreview, SidebarCalls } from "@/components/meetings/conversation/sidebar-calls";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { useActorPresence } from "@/components/presence/use-presence";
import {
  RowDropEdge,
  SectionDropZone,
  SidebarDrag,
  type DropTarget,
} from "@/components/record-sidebar/sidebar-drag";
import { SidebarGroup as SidebarGroupView } from "@/components/record-sidebar/sidebar-group";
import { sidebarDropAfter } from "@/components/record-sidebar/sidebar-order";
import { useSidebarDrag } from "@/components/record-sidebar/use-sidebar-drag";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { ControlTarget } from "@/components/ui/control-target";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Image } from "@/components/ui/image";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { agentStatus } from "@/lib/agent-work/status";
import { preferences, usePreference } from "@/lib/device-preferences";
import { badgeCount } from "@/lib/format/number";
import type { Conversation } from "@/lib/messaging/conversations";
import { recentConversations } from "@/lib/messaging/recent-conversations";
import type { ResourceStatus } from "@/lib/resource-state";
import { agentStatusOptions } from "@/queries/agent-work/server";
import { agentStatusFor } from "@/queries/agent-work/status-lookup";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { Archive, ArrowLeft, Globe, Pencil, Plus, Trash2 } from "lucide-react";

const emptyLabels = { channel: "No active channels", dm: "No conversations yet", partner: null };
const emptyViews = {
  "Archived channels": "No archived channels",
  Recent: "No recent conversations",
  Unread: "No unread conversations",
};

/** The person's own sections, and what they do with them. */
export type SidebarOrganizer = {
  sections: SidebarSection[];
  onMove: (conversationId: string, sectionId: string | null) => void;
  onPlace: (
    conversationId: string,
    sectionId: string | null,
    afterConversationId: string | null,
  ) => void;
  onCreate: (conversation?: Conversation) => void;
  onRename: (section: SidebarSection) => void;
  onDelete: (section: SidebarSection) => void;
  onReorder: (sectionIds: string[]) => void;
  onHide: (conversation: Conversation) => void;
  onRemoved: (conversationId: string) => Promise<void> | void;
};

type ConversationLinks = {
  viewerId: string;
  selectedId?: string;
  onSelect: (id: string) => void;
  conversationLink: (id: string) => LinkProps;
  organizer: SidebarOrganizer;
};

type ConversationRows = ConversationLinks & { mobile?: boolean };

function dropAfter(groups: SidebarGroup[], conversationId: string, target: DropTarget) {
  const row = target.row;
  const group = groups.find(
    (c) =>
      (c.section?.id ?? null) === target.sectionId &&
      c.items.some((item) => item.id === row?.itemId),
  );
  if (!row || !group) return undefined;
  return sidebarDropAfter(
    group.items.map((item) => item.id),
    conversationId,
    row,
  );
}

function rowLinks({ selectedId, ...links }: ConversationRows, conversation: Conversation) {
  return { ...links, selected: selectedId === conversation.id };
}

function moveBetweenConversations(event: KeyboardEvent<HTMLDivElement>) {
  moveRovingFocus(event, "[data-conversation-item]");
}

export function ConversationSidebar({
  conversations,
  state,
  renderSectionActions,
  onCreateChannel,
  loading = false,
  invitations,
  archived = false,
  onShowArchived,
  onBackToMessages,
  onCreate,
  ...links
}: ConversationLinks & {
  conversations: Conversation[];
  state: ResourceStatus;
  renderSectionActions: (section: "channel" | "dm") => ReactNode;
  onCreateChannel: (section: SidebarSection) => void;
  loading?: boolean;
  invitations?: ReactNode;
  archived?: boolean;
  onShowArchived?: () => void;
  onBackToMessages?: () => void;
  onCreate?: () => void;
}) {
  const showList = state !== "unavailable" && state !== "error";
  const mobile = !useMinWidth("md");
  const baseTitle = mobile ? "Chat" : "Messages";
  const rowContext = { ...links, mobile };
  const { organizationId, userId } = useWorkspaceScope();
  const showActions = showList && !archived;
  const { view, setView, ref } = useMobileChatPosition(
    `${userId}:${organizationId}`,
    mobile && showActions,
    loading,
  );
  const history = usePreference(preferences.recentConversations({ userId, organizationId }));
  const activeView = mobile ? view : "All";
  const filter = archived ? "Archived channels" : activeView;
  let flatItems = conversations;
  if (filter === "Recent") flatItems = recentConversations(conversations, history);
  if (filter === "Unread") flatItems = conversations.filter((item) => item.unreadCount);
  const groups = sidebarGroups(conversations, links.organizer.sections);
  const grouped = filter === "All";
  const emptyFlat = !grouped && !loading && !flatItems.length;

  const groupActions = ({ section, builtIn }: SidebarGroup) => {
    if (section)
      return (
        <SectionHeaderMenu
          section={section}
          onCreateChannel={() => onCreateChannel(section)}
          onRename={() => links.organizer.onRename(section)}
          onDelete={() => links.organizer.onDelete(section)}
        />
      );
    if (mobile && builtIn === "dm") return null;
    if (builtIn === "channel" || builtIn === "dm") return renderSectionActions(builtIn);
    return null;
  };

  const sidebarContent = (
    <PageSidebarContent
      ref={archived ? undefined : ref}
      onKeyDown={moveBetweenConversations}
      variant={emptyFlat ? "empty" : "list"}
    >
      {grouped ? (
        <>
          {invitations}
          {groups.map((group) => (
            <ConversationSection
              key={group.key}
              group={group}
              loading={loading && conversations.length === 0}
              actions={groupActions(group)}
              {...rowContext}
            />
          ))}
        </>
      ) : (
        <FlatConversations filter={filter} items={flatItems} loading={loading} {...rowContext} />
      )}
    </PageSidebarContent>
  );

  return (
    <SidebarCalls>
      <PageSidebar id={sidebarId} aria-label="Conversations" aria-busy={loading}>
        <ControlTarget asChild mode="phone-icons">
          <PageSidebarHeader
            mobileSearch
            title={archived ? "Archived channels" : baseTitle}
            leading={
              archived &&
              onBackToMessages && (
                <IconAction label="Back to messages" onClick={onBackToMessages}>
                  <ArrowLeft />
                </IconAction>
              )
            }
            actions={
              showActions && (
                <>
                  {mobile ? (
                    renderSectionActions("dm")
                  ) : (
                    <IconAction
                      label="Create channel or section"
                      onClick={onCreate ?? (() => links.organizer.onCreate())}
                    >
                      <Plus aria-hidden="true" />
                    </IconAction>
                  )}
                  {onShowArchived && (
                    <DropdownMenu>
                      <MoreActionsTrigger label="Messages options" />
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={onShowArchived}>
                          <Archive />
                          Archived channels
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </>
              )
            }
          />
        </ControlTarget>
        {mobile && showActions && (
          <div role="group" aria-label="Chat views" className="grid grid-cols-3 gap-1 px-3 py-1">
            {(["All", "Unread", "Recent"] as const).map((name) => (
              <Button
                key={name}
                variant="ghost"
                size="selection"
                aria-pressed={filter === name}
                onClick={() => setView(name)}
              >
                <span className="text-xs">{name}</span>
              </Button>
            ))}
          </div>
        )}
        {showList &&
          (grouped ? (
            <SidebarDrag
              onDrop={(conversationId, target) => {
                const conversation = conversations.find((item) => item.id === conversationId);
                if (!conversation) return;
                if (target.row) {
                  const after = dropAfter(groups, conversationId, target);
                  if (after !== undefined)
                    links.organizer.onPlace(conversationId, target.sectionId, after);
                } else if ((conversation.sidebarSectionId ?? null) !== target.sectionId)
                  links.organizer.onMove(conversationId, target.sectionId);
              }}
              renderOverlay={(conversationId) => {
                const conversation = conversations.find((item) => item.id === conversationId);
                return conversation ? (
                  <div
                    className={cn(
                      buttonVariants({ variant: "sidebar" }),
                      "w-56 cursor-grabbing justify-start bg-popover shadow-floating ring-1 ring-foreground/10",
                    )}
                  >
                    <ConversationItemContent
                      conversation={conversation}
                      viewerId={links.viewerId}
                      mobile={mobile}
                    />
                  </div>
                ) : null;
              }}
            >
              {sidebarContent}
            </SidebarDrag>
          ) : (
            sidebarContent
          ))}
      </PageSidebar>
    </SidebarCalls>
  );
}

function FlatConversations({
  filter,
  items,
  loading,
  ...links
}: ConversationRows & {
  filter: keyof typeof emptyViews;
  items: Conversation[];
  loading: boolean;
}) {
  const archived = filter === "Archived channels";
  const rows = (
    <>
      {archived && loading && <LoadingRow />}
      {items.map((conversation) => (
        <ConversationSidebarItem
          key={conversation.id}
          conversation={conversation}
          filed={
            !archived &&
            links.organizer.sections.some((section) => section.id === conversation.sidebarSectionId)
          }
          sectionLabel={filter}
          {...rowLinks(links, conversation)}
        />
      ))}
      {!loading && !items.length && (
        <ContentNotice
          variant="compact"
          title={emptyViews[filter]}
          description={archived ? "Channels you archive will appear here." : undefined}
        />
      )}
    </>
  );
  if (!archived) return rows;
  return (
    <section aria-label={filter}>
      <div className="mt-1 flex flex-col gap-0.5">{rows}</div>
    </section>
  );
}

function SectionHeaderMenu({
  section,
  onCreateChannel,
  onRename,
  onDelete,
}: {
  section: SidebarSection;
  onCreateChannel: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { later, onCloseAutoFocus } = useAfterClose();
  return (
    <DropdownMenu>
      <MoreActionsTrigger
        label="Section options"
        size="icon-xs"
        aria-label={`Options for ${section.name}`}
      />
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuItem onSelect={() => later(onCreateChannel)}>
          <Plus aria-hidden="true" /> New channel…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => later(onRename)}>
          <Pencil aria-hidden="true" /> Rename section…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => later(onDelete)}>
          <Trash2 aria-hidden="true" /> Delete section…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ConversationSection({
  group,
  loading,
  actions,
  ...links
}: ConversationRows & {
  group: SidebarGroup;
  loading?: boolean;
  actions?: ReactNode;
}) {
  const { items, builtIn, label } = group;
  const collapsedSections = usePreference(preferences.conversationSections);
  const collapsed = collapsedSections[group.key] ?? false;
  if (builtIn === "partner" && !items.length) return null;
  const row = (conversation: Conversation) => (
    <ConversationSidebarItem
      key={conversation.id}
      conversation={conversation}
      filed={!!group.section}
      sectionLabel={label}
      {...rowLinks(links, conversation)}
    />
  );
  const pinned = collapsed ? items.find((c) => c.id === links.selectedId) : undefined;
  const listed = pinned ? items.filter((c) => c !== pinned) : items;
  const empty = builtIn ? emptyLabels[builtIn] : "Drag conversations here";

  return (
    <SectionDropZone
      id={`section:${group.key}`}
      target={{ sectionId: group.section?.id ?? null, label }}
    >
      <SidebarGroupView
        label={label}
        count={items.length}
        countLabel="conversations"
        collapsed={collapsed}
        mobile={links.mobile}
        custom={!!group.section}
        actions={actions}
        pinned={pinned && row(pinned)}
        onOpenChange={(open) =>
          preferences.conversationSections.write({ ...collapsedSections, [group.key]: !open })
        }
      >
        <div className="mt-0.5 flex flex-col gap-0.5">
          {loading && (builtIn === "channel" || builtIn === "dm") && (
            <div
              role="status"
              aria-label={builtIn === "dm" ? "Loading direct messages" : "Loading channels"}
            >
              <LoadingRow />
              <LoadingRow />
            </div>
          )}
          {listed.map(row)}
        </div>
        {!loading && items.length === 0 && empty && (
          <div className="px-2 py-1">
            <ContentNotice variant="inline" title={empty} />
          </div>
        )}
      </SidebarGroupView>
    </SectionDropZone>
  );
}

function LoadingRow() {
  return (
    <div
      aria-hidden="true"
      className={cn(buttonVariants({ variant: "sidebar" }), "w-full justify-start")}
    >
      <div className="size-4 shrink-0">
        <Skeleton />
      </div>
      <span className="min-w-0 flex-1">
        <SkeletonText width="7rem" />
      </span>
    </div>
  );
}

/**
 * One conversation row. Its props stay equal while its conversation is unchanged, so a list
 * render, such as an unread change in another conversation, skips it.
 */
const ConversationSidebarItem = memo(function ConversationSidebarItem({
  conversation,
  viewerId,
  selected,
  onSelect,
  conversationLink,
  organizer,
  filed = false,
  mobile = false,
  sectionLabel,
}: Omit<ConversationRows, "selectedId"> & {
  conversation: Conversation;
  selected: boolean;
  filed?: boolean;
  sectionLabel: string;
}) {
  const sectionId = filed ? (conversation.sidebarSectionId ?? null) : null;
  const drag = useSidebarDrag(conversation.id, sectionId, sectionLabel);
  const { organizationId } = useWorkspaceScope();
  return (
    <ConversationRowActions
      conversation={conversation}
      organizer={organizer}
      sectionId={sectionId}
      renderRow={(menuButton) => (
        <div
          ref={drag.ref}
          className={cn(
            "group/row relative flex items-center gap-1 md:pr-1",
            drag.isDragging && "opacity-40",
          )}
        >
          <div className="grid min-w-0 flex-1 grid-cols-1 max-md:shrink-0">
            <Button asChild variant="sidebar" size={mobile ? "selection" : "default"}>
              <IntentLink
                {...conversationLink(conversation.id)}
                {...drag.listeners}
                intent={{
                  organizationId,
                  kind: "conversation",
                  id: conversation.id,
                  enabled: !selected && conversation.joined && !drag.isDragging,
                }}
                draggable={false}
                data-conversation-item=""
                aria-current={selected ? "page" : undefined}
                onClickCapture={(event) => {
                  if (!drag.endsDrag()) return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={() => onSelect(conversation.id)}
              >
                <ConversationItemContent
                  conversation={conversation}
                  viewerId={viewerId}
                  mobile={mobile}
                />
              </IntentLink>
            </Button>
          </div>
          <RowActions label="Conversation actions" alwaysVisible={mobile}>
            {menuButton}
          </RowActions>
          <RowDropEdge itemId={conversation.id} />
        </div>
      )}
    />
  );
});

type ConversationItemProps = { conversation: Conversation; viewerId: string; mobile: boolean };

function conversationListDescription(c: Conversation) {
  if (c.kind === "channel") {
    if (c.private) return "Private channel";
    return c.partner ? "Shared channel" : "Channel";
  }
  if (c.kind === "agent_dm") return undefined;
  if (c.kind === "group") return "Group conversation";
  if (c.kind === "discussion") return "Discussion";
  return "Direct message";
}

function ConversationItemContent({ conversation, viewerId, mobile }: ConversationItemProps) {
  const actorId = conversationPresenceActor(conversation.kind, conversation.members, viewerId);
  const description = mobile ? conversationListDescription(conversation) : undefined;
  const agent =
    conversation.kind === "agent_dm"
      ? conversation.members.find((member) => member.type === "agent")
      : undefined;
  const titleClassName = cn(
    mobile && "font-medium text-foreground",
    !!conversation.unreadCount && rowTitleVariants({ state: "unread" }),
  );
  return (
    <>
      <ConversationSidebarIcon
        conversation={conversation}
        viewerId={viewerId}
        actorId={actorId}
        agent={agent}
        mobile={mobile}
      />
      <span className="min-w-0 flex-1">
        {agent ? (
          <AgentName
            name={conversationName(conversation)}
            provider={agent.provider}
            className={titleClassName}
          />
        ) : (
          <span className={cn("block truncate", titleClassName)}>
            {conversationName(conversation)}
          </span>
        )}
        {description && (
          <span className="block truncate text-xs text-muted-foreground">{description}</span>
        )}
      </span>
      <SidebarCallPreview conversationId={conversation.id} />
      {conversation.partner && (conversation.kind !== "channel" || conversation.private) && (
        <ActionTooltip label="Includes people from another organization">
          <span
            role="img"
            aria-label="Includes people from another organization"
            tabIndex={0}
            className="shrink-0 text-muted-foreground"
          >
            <Globe aria-hidden="true" className="size-3.5" />
          </span>
        </ActionTooltip>
      )}
      <span className="ml-auto flex shrink-0">
        <ConversationUnreadBadge conversation={conversation} />
      </span>
    </>
  );
}

function DmConversationAvatar({
  conversation,
  viewerId,
  actorId,
  mobile,
}: ConversationItemProps & { actorId?: string }) {
  const presence = useActorPresence(actorId ? [actorId] : []);
  return (
    <ConversationAvatar
      kind={conversation.kind}
      members={conversation.members}
      viewerId={viewerId}
      presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
      size={mobile ? "lg" : "xs"}
    />
  );
}

function ConversationSidebarIcon({
  conversation,
  viewerId,
  actorId,
  agent,
  mobile,
}: ConversationItemProps & { actorId?: string; agent?: Conversation["members"][number] }) {
  if (agent) return <AgentSidebarAvatar agent={agent} mobile={mobile} />;
  if (conversation.kind === "dm")
    return (
      <DmConversationAvatar
        conversation={conversation}
        viewerId={viewerId}
        actorId={actorId}
        mobile={mobile}
      />
    );
  const partner = conversation.kind === "channel" && conversation.partner;
  const partnerOrg = partner ? conversation.organizations.find((o) => !o.own) : undefined;
  return (
    <span
      className={cn(
        "shrink-0",
        mobile && "flex size-9 items-center justify-center rounded-lg bg-inset text-foreground",
      )}
    >
      <span
        className={cn(
          "flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-sm",
          mobile && "size-6",
        )}
      >
        <Image
          src={partnerOrg?.logo}
          alt={`${partnerOrg?.name} logo`}
          layout="fill"
          fit="contain"
          fallback={
            <SidebarKindIcon
              kind={conversation.kind}
              private={conversation.private}
              partner={partner}
            />
          }
        />
      </span>
    </span>
  );
}

function SidebarKindIcon({
  kind,
  private: locked,
  partner,
}: Pick<Conversation, "kind" | "private" | "partner">) {
  const icon = <ConversationKindIcon kind={kind} private={locked} className="size-4 shrink-0" />;
  if (kind !== "channel" || (!locked && !partner)) return icon;
  return (
    <ActionTooltip label={locked ? "Private channel" : "Channel shared with another organization"}>
      <span
        role="img"
        aria-label={locked ? "Private channel" : "Partner channel"}
        tabIndex={0}
        className="shrink-0"
      >
        {locked ? icon : <Globe aria-hidden="true" className="size-4" />}
      </span>
    </ActionTooltip>
  );
}

function AgentSidebarAvatar({
  agent,
  mobile,
}: {
  agent: Conversation["members"][number];
  mobile?: boolean;
}) {
  const { agentId, avatar, name, provider } = agent;
  const { userId, organizationId } = useWorkspaceScope();
  const realtimeLive = useRealtimeLive(organizationId);
  const selectWorking = useCallback(
    (statuses: AgentStatusView[]) => {
      const status = agentStatusFor(statuses, agentId ?? "");
      return !!status && agentStatus(status).tone === "working";
    },
    [agentId],
  );
  const { data: working } = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: !provider,
    select: selectWorking,
  });
  return (
    <span className="relative -mx-0.5 inline-flex shrink-0">
      <ActorAvatar actor={{ kind: "agent", name, avatar, provider }} size={mobile ? "lg" : "xs"} />
      {working && <WorkIndicator tone="working" compact />}
    </span>
  );
}

function ConversationUnreadBadge({ conversation }: { conversation: Conversation }) {
  const { mentionCount, unreadCount, badgeCount: badged } = conversation;
  const unread = (count = 0) => `${count} unread ${count === 1 ? "message" : "messages"}`;
  if (mentionCount)
    return (
      <CountBadge
        className="ml-auto"
        aria-label={`${mentionCount} ${mentionCount === 1 ? "mention" : "mentions"}, ${unread(unreadCount)}`}
      >
        @{badgeCount(mentionCount)}
      </CountBadge>
    );
  if (!badged) return null;
  return (
    <CountBadge className="ml-auto" aria-label={unread(badged)}>
      {badgeCount(badged)}
    </CountBadge>
  );
}
