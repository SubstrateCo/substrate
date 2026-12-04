import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";

import type { KeyboardEvent, ReactNode } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { conversationPresenceActor } from "../conversation-presence";
import { sidebarId } from "./conversation-sidebar-focus";
import { WorkIndicator } from "@/components/agent-work/work-ui";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { emphasisVariants } from "@/components/layout/emphasis";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarGroupTitle,
} from "@/components/layout/page-layout";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { useActorPresence } from "@/components/presence/use-presence";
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
import { cn } from "cn";
import { ChevronRight, Globe } from "lucide-react";

const sectionLabels = { channel: "Channels", partner: "Partner channels", dm: "Direct messages" };
const emptyLabels = { channel: "No channels yet", dm: "No conversations yet" };

type ConversationSectionActions = (section: "channel" | "dm") => ReactNode;

type ConversationLinks = {
  viewerId: string;
  selectedId?: string;
  onSelect: (id: string) => void;
  conversationLink: (id: string) => LinkProps;
};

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
  recentConversations,
  state,
  renderSectionActions,
  loading = false,
  invitations,
  ...links
}: ConversationLinks & {
  conversations: Conversation[];
  recentConversations: Conversation[];
  state: ResourceStatus;
  renderSectionActions: ConversationSectionActions;
  loading?: boolean;
  invitations?: ReactNode;
}) {
  const showList = state !== "unavailable" && state !== "error";
  return (
    <PageSidebar id={sidebarId} aria-label="Conversations" aria-busy={loading}>
      <PageSidebarHeader title="Messages" />
      {showList && (
        <PageSidebarContent onKeyDown={moveBetweenConversations}>
          {recentConversations.length > 0 && (
            <section aria-label="Recent conversations" className="md:hidden">
              <PageSidebarGroupTitle>Recent conversations</PageSidebarGroupTitle>
              <div className="flex flex-col gap-0.5">
                {recentConversations.map((conversation) => (
                  <ConversationSidebarItem
                    key={conversation.id}
                    conversation={conversation}
                    {...links}
                  />
                ))}
              </div>
            </section>
          )}
          {invitations}
          {(["channel", "partner", "dm"] as const).map((section) => (
            <ConversationSection
              key={section}
              section={section}
              conversations={conversations}
              loading={loading}
              renderSectionActions={renderSectionActions}
              {...links}
            />
          ))}
        </PageSidebarContent>
      )}
    </PageSidebar>
  );
}

function ConversationSection({
  section,
  conversations,
  loading,
  renderSectionActions,
  ...links
}: ConversationLinks & {
  section: keyof typeof sectionLabels;
  conversations: Conversation[];
  loading: boolean;
  renderSectionActions: ConversationSectionActions;
}) {
  const items = conversations.filter((conversation) =>
    section === "dm"
      ? conversation.kind !== "channel"
      : conversation.kind === "channel" && !!conversation.partner === (section === "partner"),
  );
  const collapsedSections = usePreference(preferences.conversationSections);
  const collapsed = collapsedSections[section] ?? false;
  const setCollapsed = (next: boolean) =>
    preferences.conversationSections.write({ ...collapsedSections, [section]: next });
  const pinned = collapsed
    ? items.find((conversation) => conversation.id === links.selectedId)
    : undefined;
  const listed = pinned ? items.filter((conversation) => conversation !== pinned) : items;
  if (section === "partner" && !items.length) return null;
  return (
    <Collapsible open={!collapsed} onOpenChange={(open) => setCollapsed(!open)} asChild>
      <section aria-label={sectionLabels[section]}>
        <div className="flex h-7 items-center justify-between gap-1 pr-1 pl-2">
          <Heading level={2} variant="inherit" className="min-w-0">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="disclosure" size="xs" className="-ml-2">
                {sectionLabels[section]}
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
          {section !== "partner" && renderSectionActions(section)}
        </div>
        {pinned && (
          <div className="mt-0.5">
            <ConversationSidebarItem conversation={pinned} {...links} />
          </div>
        )}
        <CollapsibleContent className="-mx-1 -my-0.5">
          <div className="px-1 py-0.5">
            <div className="mt-0.5 flex flex-col gap-0.5">
              {loading && conversations.length === 0 && (
                <div
                  role="status"
                  aria-label={section === "dm" ? "Loading direct messages" : "Loading channels"}
                >
                  <ConversationSidebarLoadingRow />
                  <ConversationSidebarLoadingRow />
                </div>
              )}
              {listed.map((conversation) => (
                <ConversationSidebarItem
                  key={conversation.id}
                  conversation={conversation}
                  {...links}
                />
              ))}
            </div>
            {!loading && items.length === 0 && section !== "partner" && (
              <div className="px-2 py-1">
                <ContentNotice variant="inline" title={emptyLabels[section]} />
              </div>
            )}
          </div>
        </CollapsibleContent>
      </section>
    </Collapsible>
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
      <span className={cn("min-w-0 truncate", unread && emphasisVariants({ reason: "unread" }))}>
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

function ConversationSidebarItem({
  conversation,
  viewerId,
  selectedId,
  onSelect,
  conversationLink,
}: ConversationLinks & { conversation: Conversation }) {
  return (
    <Button asChild variant="sidebar" className="w-full justify-start">
      <Link
        {...conversationLink(conversation.id)}
        data-conversation-item=""
        aria-current={selectedId === conversation.id ? "page" : undefined}
        onClick={() => onSelect(conversation.id)}
      >
        <SidebarItemContent
          icon={<ConversationSidebarIcon conversation={conversation} viewerId={viewerId} />}
          title={conversationName(conversation)}
          unread={!!conversation.unreadCount}
        >
          {conversation.partner && conversation.kind !== "channel" && (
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
          <ConversationUnreadBadge conversation={conversation} />
        </SidebarItemContent>
      </Link>
    </Button>
  );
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
  const statuses = useQuery(agentStatusOptions(userId, organizationId));
  const status = statuses.data?.find((entry) => entry.userAgentId === agentId);
  const working = status && agentStatus(status).tone === "working";
  return (
    <span className="relative -mx-0.5 inline-flex shrink-0">
      <ActorAvatar actor={{ kind: "agent", name, avatar }} size="xs" />
      {working && <WorkIndicator tone="working" compact />}
    </span>
  );
}

function ConversationUnreadBadge({ conversation }: { conversation: Conversation }) {
  const { mentionCount, unreadCount } = conversation;
  const unread = `${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}`;
  if (mentionCount)
    return (
      <CountBadge
        className="ml-auto"
        aria-label={`${mentionCount} ${mentionCount === 1 ? "mention" : "mentions"}, ${unread}`}
      >
        @{badgeCount(mentionCount)}
      </CountBadge>
    );
  if (!unreadCount) return null;
  return (
    <CountBadge className="ml-auto" aria-label={unread}>
      {badgeCount(unreadCount)}
    </CountBadge>
  );
}
