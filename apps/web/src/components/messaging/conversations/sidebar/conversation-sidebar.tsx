import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { useQuery } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";

import { useCallback, useEffect, useRef, memo, type KeyboardEvent, type ReactNode } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { ConversationRowActions } from "./conversation-row-actions";
import { useMobileChatPosition } from "./mobile-chat-position";
import {
  RowDropEdge,
  SectionDropZone,
  SidebarDrag,
  type DropTarget,
  type RowData,
} from "./sidebar-drag";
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
import { rowTitleVariants } from "@/components/layout/row-state";
import { IntentLink } from "@/components/links/intent-link";
import { SidebarCallPreview, SidebarCalls } from "@/components/meetings/conversation/sidebar-calls";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ControlTarget } from "@/components/ui/control-target";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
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
import { useRealtimeLive } from "@/queries/realtime/health";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { cn } from "cn";
import { Archive, ArrowLeft, ChevronRight, Globe, Pencil, Plus, Trash2 } from "lucide-react";

const emptyLabels = { channel: "No active channels", dm: "No conversations yet" };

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
      c.items.some((item) => item.id === row?.conversationId),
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

function rowLinks({ selectedId, ...links }: ConversationRows, conversation: Conversation) {
  return { ...links, selected: selectedId === conversation.id };
}

function moveBetweenConversations(event: KeyboardEvent<HTMLDivElement>) {
  const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const current = event.target;
  if (!move || !(current instanceof HTMLElement) || !current.matches("[data-conversation-item]"))
    return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-conversation-item]")];
  const index = items.indexOf(current) + move;
  if (index < 0 || index >= items.length) return;
  event.preventDefault();
  items[index].focus();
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
  const { view, setView, ref } = useMobileChatPosition(
    `${userId}:${organizationId}`,
    mobile && showList && !archived,
    loading,
  );
  const history = usePreference(preferences.recentConversations({ userId, organizationId }));
  const filter = mobile && !archived ? view : "All";
  let results: Conversation[] = [];
  if (filter === "Recent") results = recentConversations(conversations, history);
  if (filter === "Unread") results = conversations.filter((item) => item.unreadCount);

  const groups = sidebarGroups(conversations, links.organizer.sections);
  const grouped = !archived && filter === "All";
  const flatItems = archived ? conversations : results;
  const emptyFlat = !grouped && !loading && !flatItems.length;
  let emptyTitle = "No unread conversations";
  if (archived) emptyTitle = "No archived channels";
  else if (filter === "Recent") emptyTitle = "No recent conversations";

  const flatContent = !grouped && (
    <>
      {archived && loading && <LoadingRow />}
      {flatItems.map((conversation) => (
        <ConversationSidebarItem
          key={conversation.id}
          conversation={conversation}
          filed={
            !archived &&
            links.organizer.sections.some((section) => section.id === conversation.sidebarSectionId)
          }
          sectionLabel={archived ? "Archived channels" : filter}
          {...rowLinks(rowContext, conversation)}
        />
      ))}
      {emptyFlat && (
        <ContentNotice
          variant="compact"
          title={emptyTitle}
          description={archived ? "Channels you archive will appear here." : undefined}
        />
      )}
    </>
  );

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

  let contentBody: ReactNode = flatContent;
  if (archived)
    contentBody = (
      <section aria-label="Archived channels">
        <div className="mt-1 flex flex-col gap-0.5">{flatContent}</div>
      </section>
    );
  else if (grouped)
    contentBody = (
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
    );

  const sidebarContent = (
    <PageSidebarContent
      ref={archived ? undefined : ref}
      onKeyDown={moveBetweenConversations}
      variant={emptyFlat ? "empty" : "list"}
    >
      {contentBody}
    </PageSidebarContent>
  );

  return (
    <SidebarCalls>
      <PageSidebar
        id={sidebarId}
        aria-label="Conversations"
        aria-busy={loading}
        mobileSurface="surface"
      >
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
              showList &&
              !archived && (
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
        {mobile && showList && !archived && (
          <div role="group" aria-label="Chat views" className="grid grid-cols-3 gap-1 px-3 py-1">
            {(["All", "Unread", "Recent"] as const).map((name) => (
              <Button
                key={name}
                variant="ghost"
                size="selection"
                aria-pressed={filter === name}
                onClick={() => setView(name)}
              >
                {name}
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
  let empty: string | null = "Drag conversations here";
  if (builtIn === "channel" || builtIn === "dm") empty = emptyLabels[builtIn];
  else if (builtIn) empty = null;

  return (
    <SectionDropZone
      id={`section:${group.key}`}
      target={{ sectionId: group.section?.id ?? null, label }}
    >
      <Collapsible
        open={!collapsed}
        onOpenChange={(open) =>
          preferences.conversationSections.write({ ...collapsedSections, [group.key]: !open })
        }
        asChild
      >
        <section aria-label={label} className="group/section">
          <div className="flex h-7 items-center justify-between gap-1 pr-1 pl-2 max-md:h-12 max-md:pr-0">
            <div className="min-w-0 flex-1">
              <Heading level={2} variant="inherit">
                <span className="-ml-2 inline-grid max-w-full min-w-0 grid-cols-1">
                  <CollapsibleTrigger asChild>
                    <Button
                      type="button"
                      variant="disclosure"
                      size={links.mobile ? "selection" : "xs"}
                    >
                      <span className="truncate">{label}</span>
                      {collapsed && items.length > 0 && (
                        <span className="font-normal tabular-nums">
                          {items.length}
                          <span className="sr-only"> conversations</span>
                        </span>
                      )}
                      <ChevronRight
                        aria-hidden="true"
                        className={cn(
                          "transition-transform duration-150 ease-out",
                          !collapsed && "rotate-90",
                        )}
                      />
                    </Button>
                  </CollapsibleTrigger>
                </span>
              </Heading>
            </div>
            {group.section ? (
              <RowActions label={`${label} actions`} revealGroup="section">
                {actions}
              </RowActions>
            ) : (
              actions
            )}
          </div>
          {pinned && <div className="mt-0.5">{row(pinned)}</div>}
          <CollapsibleContent asChild>
            <div className="-mx-1 -my-0.5">
              <div className="px-1 py-0.5">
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
              </div>
            </div>
          </CollapsibleContent>
        </section>
      </Collapsible>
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

function useConversationDrag(conversationId: string, sectionId: string | null, label: string) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: conversationId,
    data: { conversationId },
  });
  const data: RowData = { sectionId, label, rowId: conversationId };
  const { setNodeRef: setDropRef } = useDroppable({
    id: `row:${label}:${conversationId}`,
    data,
  });
  const ref = useCallback(
    (node: HTMLElement | null) => {
      setNodeRef(node);
      setDropRef(node);
    },
    [setNodeRef, setDropRef],
  );
  const wasDragging = useRef(false);
  const droppedAt = useRef(0);
  useEffect(() => {
    if (wasDragging.current && !isDragging) droppedAt.current = performance.now();
    wasDragging.current = isDragging;
  }, [isDragging]);
  return {
    ref,
    listeners,
    isDragging,
    endsDrag: () => performance.now() - droppedAt.current < 250,
  };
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
  const drag = useConversationDrag(conversation.id, sectionId, sectionLabel);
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
            "group/row relative max-md:flex max-md:items-center max-md:gap-1",
            drag.isDragging && "opacity-40",
          )}
        >
          <div className="grid min-w-0 grid-cols-1 max-md:flex-1 max-md:shrink-0">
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
          <div className="absolute inset-y-0 right-1 flex items-center max-md:static">
            <RowActions label="Conversation actions" alwaysVisible={mobile}>
              {menuButton}
            </RowActions>
          </div>
          <RowDropEdge conversationId={conversation.id} />
        </div>
      )}
    />
  );
});

type ConversationItemProps = { conversation: Conversation; viewerId: string; mobile?: boolean };

function conversationListDescription(c: Conversation) {
  if (c.kind === "channel") {
    if (c.private) return "Private channel";
    return c.partner ? "Shared channel" : "Channel";
  }
  if (c.kind === "agent_dm") return "Agent";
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
    description && "font-medium text-foreground",
    !!conversation.unreadCount && rowTitleVariants({ state: "unread" }),
  );
  return (
    <>
      <ConversationSidebarIcon
        conversation={conversation}
        viewerId={viewerId}
        actorId={actorId}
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
      <span className="ml-auto flex shrink-0 md:group-focus-within/row:invisible md:group-hover/row:invisible md:group-has-aria-expanded/row:invisible">
        <ConversationUnreadBadge conversation={conversation} />
      </span>
    </>
  );
}

function ConversationSidebarIcon({
  conversation,
  viewerId,
  actorId,
  mobile,
}: ConversationItemProps & { actorId?: string }) {
  const presence = useActorPresence(actorId ? [actorId] : []);
  const agent =
    conversation.kind === "agent_dm"
      ? conversation.members.find((m) => m.type === "agent")
      : undefined;
  if (agent) return <AgentSidebarAvatar agent={agent} mobile={mobile} />;
  if (conversation.kind === "dm")
    return (
      <ConversationAvatar
        kind={conversation.kind}
        members={conversation.members}
        viewerId={viewerId}
        presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
        presenceCompact
        size={mobile ? "lg" : "xs"}
      />
    );
  const partnerOrg =
    conversation.kind === "channel" && conversation.partner
      ? conversation.organizations.find((o) => !o.own)
      : undefined;
  let fallback: ReactNode = (
    <ConversationKindIcon
      kind={conversation.kind}
      private={conversation.private}
      className="size-4 shrink-0"
    />
  );
  if (conversation.kind === "channel" && conversation.partner && !conversation.private)
    fallback = (
      <ActionTooltip label="Channel shared with another organization">
        <span role="img" aria-label="Partner channel" tabIndex={0} className="shrink-0">
          <Globe aria-hidden="true" className="size-4" />
        </span>
      </ActionTooltip>
    );
  else if (conversation.kind === "channel" && conversation.private)
    fallback = (
      <ActionTooltip label="Private channel">
        <span role="img" aria-label="Private channel" tabIndex={0} className="shrink-0">
          <ConversationKindIcon kind="channel" private className="size-4" />
        </span>
      </ActionTooltip>
    );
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
          fallback={fallback}
        />
      </span>
    </span>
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
  const { data: working } = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: !provider,
    select: (statuses) => {
      const status = statuses.find((entry) => entry.userAgentId === agentId);
      return !!status && agentStatus(status).tone === "working";
    },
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
