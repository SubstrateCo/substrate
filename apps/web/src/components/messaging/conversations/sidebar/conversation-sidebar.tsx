import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import {
  canHideConversation,
  compareSidebarOrder,
  type SidebarSection,
} from "@substrate/contracts/messaging/sidebar";

import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";

import { memo, type KeyboardEvent, type ReactNode } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { conversationPresenceActor } from "../conversation-presence";
import { ConversationRowActions } from "./conversation-row-actions";
import { sidebarId } from "./conversation-sidebar-focus";
import {
  RowDropEdge,
  SectionDropZone,
  SidebarDrag,
  type DropTarget,
  type SectionTarget,
} from "./sidebar-drag";
import { MessagesSidebarMenu, NewConversationAction, SectionHeaderMenu } from "./sidebar-menus";
import { useConversationDrag } from "./use-conversation-drag";
import { WorkIndicator } from "@/components/agent-work/work-ui";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarGroupTitle,
} from "@/components/layout/page-layout";
import { rowTitleVariants } from "@/components/layout/row-state";
import { useNavigationPrefetch } from "@/components/layout/use-navigation-prefetch";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { CallMark } from "@/components/presence/call-mark";
import { useActorCalls, useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentStatus } from "@/lib/agent-work/status";
import { preferences, usePreference } from "@/lib/device-preferences";
import type { Conversation } from "@/lib/messaging/conversations";
import type { ResourceStatus } from "@/lib/resource-state";
import { agentStatusOptions } from "@/queries/agent-work/server";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { ArrowLeft, ChevronRight, Globe } from "lucide-react";

const sectionLabels = { channel: "Channels", partner: "Partner channels", dm: "Direct messages" };
const emptyLabels = { channel: "No active channels", dm: "No conversations yet" };
const builtInSections = ["channel", "partner", "dm"] as const;
type BuiltInSection = (typeof builtInSections)[number];

type ConversationSectionActions = (section: "channel" | "dm") => ReactNode;

/** The person's own sections, and what they do with them. */
export type SidebarOrganizer = {
  sections: SidebarSection[];
  onMove: (conversationId: string, sectionId: string | null) => void;
  /** Places a conversation right after another in a section, or first with `null`. */
  onPlace: (
    conversationId: string,
    sectionId: string | null,
    afterConversationId: string | null,
  ) => void;
  onCreate: (conversation?: Conversation) => void;
  onRename: (section: SidebarSection) => void;
  onDelete: (section: SidebarSection) => void;
  onReorder: (sectionIds: string[]) => void;
  /** Hides a direct conversation from the sidebar until someone posts in it again. */
  onHide: (conversation: Conversation) => void;
  /** A conversation the person left, deleted or hid from its row. */
  onRemoved: (conversationId: string) => Promise<void> | void;
};

type ConversationLinks = {
  viewerId: string;
  selectedId?: string;
  onSelect: (id: string) => void;
  conversationLink: (id: string) => LinkProps;
  organizer: SidebarOrganizer;
};

type SidebarGroup = {
  key: string;
  label: string;
  items: Conversation[];
  target: SectionTarget;
  section?: SidebarSection;
  builtIn?: BuiltInSection;
};

function builtInFor(conversation: Conversation): BuiltInSection {
  if (conversation.kind !== "channel") return "dm";
  return conversation.partner ? "partner" : "channel";
}

/**
 * The person's sections first, then the built-in sections with every unfiled conversation. Each
 * section lists its conversations in the person's order.
 */
function sidebarGroups(conversations: Conversation[], sections: SidebarSection[]): SidebarGroup[] {
  const known = new Set(sections.map((section) => section.id));
  const filed = (conversation: Conversation) =>
    !!conversation.sidebarSectionId && known.has(conversation.sidebarSectionId);
  return [
    ...sections.map((section) => ({
      key: section.id,
      label: section.name,
      items: conversations
        .filter((conversation) => conversation.sidebarSectionId === section.id)
        .sort(compareSidebarOrder),
      target: { sectionId: section.id, label: section.name },
      section,
    })),
    ...builtInSections.map((builtIn) => ({
      key: builtIn,
      label: sectionLabels[builtIn],
      items: conversations
        .filter((conversation) => !filed(conversation) && builtInFor(conversation) === builtIn)
        .sort(compareSidebarOrder),
      target: { sectionId: null, label: sectionLabels[builtIn] },
      builtIn,
    })),
  ];
}

/**
 * The conversation that a dropped one goes right after, or null for first. Undefined when the drop
 * leaves it where it is.
 */
function dropAfter(groups: SidebarGroup[], conversationId: string, target: DropTarget) {
  const row = target.row;
  const group = groups.find(
    (candidate) =>
      candidate.target.sectionId === target.sectionId &&
      candidate.items.some((item) => item.id === row?.conversationId),
  );
  if (!row || !group) return undefined;
  const others = group.items.filter((item) => item.id !== conversationId);
  const at =
    others.findIndex((item) => item.id === row.conversationId) + (row.edge === "after" ? 1 : 0);
  const after = at ? others[at - 1]!.id : null;
  const current = group.items.findIndex((item) => item.id === conversationId);
  if (current !== -1 && (current ? group.items[current - 1]!.id : null) === after) return undefined;
  return after;
}

/** A row's links: it gets whether it is selected, not the selected ID that every row would share. */
function rowLinks({ selectedId, ...links }: ConversationLinks, conversation: Conversation) {
  return { ...links, selected: selectedId === conversation.id };
}

function moveBetweenConversations(event: KeyboardEvent<HTMLDivElement>) {
  const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const current = event.target;
  if (!move || !(current instanceof HTMLElement) || !current.matches("[data-conversation-item]")) {
    return;
  }
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-conversation-item]")];
  const index = items.indexOf(current) + move;
  if (index < 0 || index >= items.length) return;
  event.preventDefault();
  items[index].focus();
}

export function ConversationSidebar({
  conversations,
  recentConversations: recent,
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
  recentConversations: Conversation[];
  state: ResourceStatus;
  renderSectionActions: ConversationSectionActions;
  onCreateChannel: (section: SidebarSection) => void;
  loading?: boolean;
  invitations?: ReactNode;
  archived?: boolean;
  onShowArchived?: () => void;
  onBackToMessages?: () => void;
  onCreate?: () => void;
}) {
  const collapsedSections = usePreference(preferences.conversationSections);
  const recentCollapsed = collapsedSections.recent === true;
  const showList = state !== "unavailable" && state !== "error";
  const groups = sidebarGroups(conversations, links.organizer.sections);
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
    if (builtIn === "channel" || builtIn === "dm") return renderSectionActions(builtIn);
    return null;
  };
  return (
    <PageSidebar id={sidebarId} aria-label="Conversations" aria-busy={loading}>
      <PageSidebarHeader
        title={archived ? "Archived channels" : "Messages"}
        leading={
          archived &&
          onBackToMessages && (
            <IconAction label="Back to messages" onClick={onBackToMessages}>
              <ArrowLeft />
            </IconAction>
          )
        }
        actions={
          showList &&
          !archived && (
            <>
              <NewConversationAction onCreate={onCreate ?? (() => links.organizer.onCreate())} />
              {onShowArchived && <MessagesSidebarMenu onArchived={onShowArchived} />}
            </>
          )
        }
      />
      {showList && archived && (
        <PageSidebarContent onKeyDown={moveBetweenConversations}>
          <section aria-label="Archived channels">
            <div className="mt-1 flex flex-col gap-0.5">
              {loading && <ConversationSidebarLoadingRow />}
              {conversations.map((conversation) => (
                <ConversationSidebarItem
                  key={conversation.id}
                  conversation={conversation}
                  filed={false}
                  sectionLabel="Archived channels"
                  {...rowLinks(links, conversation)}
                />
              ))}
              {!loading && !conversations.length && (
                <ContentNotice
                  variant="compact"
                  title="No archived channels"
                  description="Channels you archive will appear here."
                />
              )}
            </div>
          </section>
        </PageSidebarContent>
      )}
      {showList && !archived && (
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
              <ConversationDragPreview conversation={conversation} viewerId={links.viewerId} />
            ) : null;
          }}
        >
          <PageSidebarContent onKeyDown={moveBetweenConversations}>
            {recent.length > 0 && (
              <Collapsible
                open={!recentCollapsed}
                onOpenChange={(open) =>
                  preferences.conversationSections.write({ ...collapsedSections, recent: !open })
                }
                asChild
              >
                <section aria-label="Recent conversations" className="md:hidden">
                  <PageSidebarGroupTitle>
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="disclosure" size="xs" className="-ml-2">
                        <span>Recent conversations</span>
                        {recentCollapsed && (
                          <span className="font-normal tabular-nums">
                            {recent.length}
                            <span className="sr-only"> conversations</span>
                          </span>
                        )}
                        <ChevronRight
                          aria-hidden="true"
                          className={recentCollapsed ? undefined : "rotate-90"}
                        />
                      </Button>
                    </CollapsibleTrigger>
                  </PageSidebarGroupTitle>
                  <CollapsibleContent>
                    <div className="flex flex-col gap-0.5">
                      {recent.map((conversation) => (
                        <ConversationSidebarItem
                          key={conversation.id}
                          conversation={conversation}
                          filed={links.organizer.sections.some(
                            (section) => section.id === conversation.sidebarSectionId,
                          )}
                          recent
                          sectionLabel="Recent conversations"
                          {...rowLinks(links, conversation)}
                        />
                      ))}
                    </div>
                  </CollapsibleContent>
                </section>
              </Collapsible>
            )}
            {invitations}
            {groups.map((group) => (
              <ConversationSection
                key={group.key}
                group={group}
                loading={loading && conversations.length === 0}
                actions={groupActions(group)}
                {...links}
              />
            ))}
          </PageSidebarContent>
        </SidebarDrag>
      )}
    </PageSidebar>
  );
}

function ConversationSection({
  group,
  loading,
  actions,
  ...links
}: ConversationLinks & {
  group: SidebarGroup;
  loading: boolean;
  actions: ReactNode;
}) {
  const { items, builtIn, label } = group;
  const collapsedSections = usePreference(preferences.conversationSections);
  const collapsed = collapsedSections[group.key] ?? false;
  const setCollapsed = (next: boolean) =>
    preferences.conversationSections.write({ ...collapsedSections, [group.key]: next });
  const pinned = collapsed
    ? items.find((conversation) => conversation.id === links.selectedId)
    : undefined;
  const listed = pinned ? items.filter((conversation) => conversation !== pinned) : items;
  if (builtIn === "partner" && !items.length) return null;
  let empty: string | null = "Drag conversations here";
  if (builtIn === "channel" || builtIn === "dm") empty = emptyLabels[builtIn];
  else if (builtIn) empty = null;
  return (
    <SectionDropZone id={`section:${group.key}`} target={group.target}>
      <Collapsible open={!collapsed} onOpenChange={(open) => setCollapsed(!open)} asChild>
        <section aria-label={label} className="group/section">
          <div className="flex h-7 items-center justify-between gap-1 pr-1 pl-2 max-md:pr-0">
            <Heading level={2} variant="inherit" className="min-w-0 flex-1">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="disclosure" size="xs" className="-ml-2 max-w-full">
                  <span className="truncate">{label}</span>
                  {collapsed && items.length > 0 && (
                    <span className="font-normal tabular-nums">
                      {items.length}
                      <span className="sr-only"> conversations</span>
                    </span>
                  )}
                  <ChevronRight
                    aria-hidden="true"
                    className={
                      collapsed
                        ? "transition-transform duration-150 ease-out"
                        : "rotate-90 transition-transform duration-150 ease-out"
                    }
                  />
                </Button>
              </CollapsibleTrigger>
            </Heading>
            {group.section ? (
              <span className="flex shrink-0 items-center opacity-0 transition-opacity duration-150 group-focus-within/section:opacity-100 group-hover/section:opacity-100 has-aria-expanded:opacity-100 motion-reduce:transition-none any-pointer-coarse:opacity-100">
                {actions}
              </span>
            ) : (
              actions
            )}
          </div>
          {pinned && (
            <div className="mt-0.5">
              <ConversationSidebarItem
                conversation={pinned}
                filed={!!group.section}
                sectionLabel={label}
                {...rowLinks(links, pinned)}
              />
            </div>
          )}
          <CollapsibleContent className="-mx-1 -my-0.5">
            <div className="px-1 py-0.5">
              <div className="mt-0.5 flex flex-col gap-0.5">
                {loading && (builtIn === "channel" || builtIn === "dm") && (
                  <div
                    role="status"
                    aria-label={builtIn === "dm" ? "Loading direct messages" : "Loading channels"}
                  >
                    <ConversationSidebarLoadingRow />
                    <ConversationSidebarLoadingRow />
                  </div>
                )}
                {listed.map((conversation) => (
                  <ConversationSidebarItem
                    key={conversation.id}
                    conversation={conversation}
                    filed={!!group.section}
                    sectionLabel={label}
                    {...rowLinks(links, conversation)}
                  />
                ))}
              </div>
              {!loading && items.length === 0 && empty && (
                <div className="px-2 py-1">
                  <ContentNotice variant="inline" title={empty} />
                </div>
              )}
            </div>
          </CollapsibleContent>
        </section>
      </Collapsible>
    </SectionDropZone>
  );
}

function SidebarItemContent({
  icon,
  title,
  unread = false,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  unread?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      {icon}
      <span className={cn("min-w-0 truncate", unread && rowTitleVariants({ state: "unread" }))}>
        {title}
      </span>
      {children}
    </>
  );
}

function ConversationSidebarLoadingRow() {
  return (
    <div
      aria-hidden="true"
      className={cn(buttonVariants({ variant: "sidebar" }), "w-full justify-start")}
    >
      <SidebarItemContent
        icon={<Skeleton className="size-4 shrink-0" />}
        title={<SkeletonText width="7rem" />}
      />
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
  recent = false,
  sectionLabel,
}: Omit<ConversationLinks, "selectedId"> & {
  conversation: Conversation;
  selected: boolean;
  filed?: boolean;
  recent?: boolean;
  /** The label of the section that shows the row, which a drag announces. */
  sectionLabel: string;
}) {
  const sectionId = filed ? (conversation.sidebarSectionId ?? null) : null;
  const drag = useConversationDrag(conversation.id, sectionId, sectionLabel, recent);
  const { organizationId } = useWorkspaceScope();
  const prefetch = useNavigationPrefetch(
    organizationId,
    "conversation",
    conversation.id,
    !selected && conversation.joined && !drag.isDragging,
  );
  return (
    <ConversationRowActions
      conversation={conversation}
      sections={organizer.sections}
      sectionId={sectionId}
      onMove={(sectionId) => organizer.onMove(conversation.id, sectionId)}
      onCreate={() => organizer.onCreate(conversation)}
      onHide={
        canHideConversation(conversation.kind) ? () => organizer.onHide(conversation) : undefined
      }
      renderRow={(menuButton) => (
        <div
          ref={drag.ref}
          className={cn(
            "group/row relative max-md:flex max-md:items-center max-md:gap-1",
            drag.isDragging && "opacity-40",
          )}
        >
          <Button
            asChild
            variant="sidebar"
            className="w-full justify-start max-md:min-w-0 max-md:flex-1"
          >
            <Link
              {...conversationLink(conversation.id)}
              {...drag.listeners}
              {...prefetch}
              draggable={false}
              data-conversation-item=""
              aria-current={selected ? "page" : undefined}
              onClickCapture={(event) => {
                // A drag that ends on its own row must not also open the conversation.
                if (!drag.endsDrag()) return;
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={() => {
                prefetch.onClick();
                onSelect(conversation.id);
              }}
            >
              <ConversationItemContent conversation={conversation} viewerId={viewerId} />
            </Link>
          </Button>
          <div className="absolute inset-y-0 right-1 flex items-center opacity-0 transition-opacity duration-150 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-aria-expanded:opacity-100 motion-reduce:transition-none max-md:static max-md:shrink-0 max-md:opacity-100 any-pointer-coarse:opacity-100">
            {menuButton}
          </div>
          {!recent && <RowDropEdge conversationId={conversation.id} />}
        </div>
      )}
    />
  );
});

function ConversationDragPreview({
  conversation,
  viewerId,
}: {
  conversation: Conversation;
  viewerId: string;
}) {
  return (
    <div
      className={cn(
        buttonVariants({ variant: "sidebar" }),
        "w-56 cursor-grabbing justify-start bg-popover shadow-floating ring-1 ring-foreground/10",
      )}
    >
      <ConversationItemContent conversation={conversation} viewerId={viewerId} />
    </div>
  );
}

function ConversationItemContent({
  conversation,
  viewerId,
}: {
  conversation: Conversation;
  viewerId: string;
}) {
  return (
    <SidebarItemContent
      icon={<ConversationSidebarIcon conversation={conversation} viewerId={viewerId} />}
      title={conversationName(conversation)}
      unread={!!conversation.unreadCount}
    >
      <ConversationCallMark conversation={conversation} viewerId={viewerId} />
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
      {/* Phones keep the count beside the always-visible menu; desktop swaps them on hover. */}
      <span className="ml-auto flex shrink-0 md:group-focus-within/row:invisible md:group-hover/row:invisible md:group-has-aria-expanded/row:invisible">
        <ConversationUnreadBadge conversation={conversation} />
      </span>
    </SidebarItemContent>
  );
}

/** A direct message shows when its other person is in a call. The icon watches their presence. */
function ConversationCallMark({
  conversation,
  viewerId,
}: {
  conversation: Conversation;
  viewerId: string;
}) {
  const actorId = conversationPresenceActor(conversation.kind, conversation.members, viewerId);
  const calls = useActorCalls(actorId ? [actorId] : []);
  return actorId && calls[actorId] ? <CallMark /> : null;
}

function ConversationSidebarIcon({
  conversation,
  viewerId,
}: {
  conversation: Conversation;
  viewerId: string;
}) {
  const actorId = conversationPresenceActor(conversation.kind, conversation.members, viewerId);
  const presence = useActorPresence(actorId ? [actorId] : []);
  const agent =
    conversation.kind === "agent_dm"
      ? conversation.members.find((member) => member.type === "agent")
      : undefined;
  if (agent)
    return <AgentSidebarAvatar agentId={agent.agentId} avatar={agent.avatar} name={agent.name} />;
  if (conversation.kind === "dm" || conversation.kind === "group")
    return (
      <ConversationAvatar
        kind={conversation.kind}
        members={conversation.members}
        viewerId={viewerId}
        presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
        presenceCompact
      />
    );
  if (conversation.kind === "channel" && conversation.partner && !conversation.private)
    return (
      <ActionTooltip label="Channel shared with another organization">
        <span role="img" aria-label="Partner channel" tabIndex={0} className="shrink-0">
          <Globe aria-hidden="true" className="size-4" />
        </span>
      </ActionTooltip>
    );
  if (conversation.kind === "channel" && conversation.private)
    return (
      <ActionTooltip label="Private channel">
        <span role="img" aria-label="Private channel" tabIndex={0} className="shrink-0">
          <ConversationKindIcon kind="channel" private className="size-4" />
        </span>
      </ActionTooltip>
    );
  return (
    <ConversationKindIcon
      kind={conversation.kind}
      private={conversation.private}
      className="size-4 shrink-0"
    />
  );
}

function AgentSidebarAvatar({
  agentId,
  avatar,
  name,
}: {
  agentId: string | null;
  avatar: AgentAvatarCode | null;
  name: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const realtimeLive = useRealtimeLive(organizationId);
  // Only whether it works: status activity updates every few seconds while it does.
  const { data: working } = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    select: (statuses) => {
      const status = statuses.find((entry) => entry.userAgentId === agentId);
      return !!status && agentStatus(status).tone === "working";
    },
  });
  return (
    <span className="relative -mx-0.5 inline-flex shrink-0">
      <ActorAvatar actor={{ kind: "agent", name, avatar }} size="xs" />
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
  // Other unread messages, such as channel chatter below the reader's level, only bold the name.
  if (!badged) return null;
  return (
    <CountBadge className="ml-auto" aria-label={unread(badged)}>
      {badgeCount(badged)}
    </CountBadge>
  );
}
