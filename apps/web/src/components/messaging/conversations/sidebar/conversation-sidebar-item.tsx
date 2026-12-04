import { conversationName } from "@substrate/contracts/messaging/conversations";

import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { AgentSidebarAvatar } from "./agent-sidebar-avatar";
import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { conversationPresenceActor } from "../conversation-presence";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { emphasisVariants } from "@/components/layout/emphasis";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import type { Conversation } from "@/lib/messaging/conversations";
import { cn } from "cn";
import { Globe } from "lucide-react";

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

export function ConversationSidebarLoadingRow() {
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

export function ConversationSidebarItem({
  conversation,
  viewerId,
  selected,
  onSelect,
  link,
}: {
  conversation: Conversation;
  viewerId: string;
  selected: boolean;
  onSelect: () => void;
  link: LinkProps;
}) {
  return (
    <Button asChild variant="sidebar" className="w-full justify-start">
      <Link
        {...link}
        data-conversation-item=""
        aria-current={selected ? "page" : undefined}
        onClick={onSelect}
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
