import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useRef, useState, type ReactNode } from "react";

import { ownOrganizationFirst, type ChannelOrganization } from "./channel-organizations";
import { ConversationAvatar } from "./conversation-avatar";
import { ConversationKindIcon } from "./conversation-kind-icon";
import { ConversationOrganizations } from "./conversation-organizations";
import { conversationPresenceActor } from "./conversation-presence";
import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { IconAction } from "@/components/feedback/icon-action";
import { Tag } from "@/components/feedback/tag";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout";
import { ActorAvatar, ActorKindSuffix } from "@/components/people/actor-avatar";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { actorIdentity } from "@/lib/actors/identity";
import type { ConversationVisibility } from "@/lib/messaging/conversations";
import { UserPlus, Users } from "lucide-react";

export type HeaderMember = {
  actorId: string;
  userId: string | null;
  name: string;
  image?: string | null;
  avatar?: AgentAvatarCode | null;
  type: "human" | "agent";
  agentId?: string | null;
  external?: boolean;
  organizationId: string;
};

export const membersButtonSelector = "[data-conversation-members]";

function MembersButton({
  members,
  organizations,
  renderMemberAction,
}: {
  members: HeaderMember[];
  organizations: ChannelOrganization[];
  renderMemberAction?: (member: HeaderMember) => ReactNode;
}) {
  const label = `${members.length} ${members.length === 1 ? "member" : "members"}`;
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const presence = useActorPresence(
    open ? members.filter((member) => member.type === "human").map((member) => member.actorId) : [],
    "foreground",
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <ActionTooltip label="Members">
        <PopoverTrigger asChild>
          <Button
            variant="disclosure"
            size="sm"
            aria-label={`Members, ${label}`}
            data-conversation-members=""
          >
            <Users aria-hidden="true" />
            <span className="tabular-nums">{members.length}</span>
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        variant="reference"
        align="end"
        className="w-72"
        aria-label="Members"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          list.current?.focus();
        }}
      >
        <p className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">{label}</p>
        <ul ref={list} tabIndex={-1} className="max-h-80 overflow-y-auto p-1 outline-none">
          {ownOrganizationFirst(organizations).flatMap((org) => [
            <li key={org.id} className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
              {org.name}
              {org.own && " · Your organization"}
            </li>,
            ...members
              .filter((member) => member.organizationId === org.id)
              .map((member) => (
                <li
                  key={member.actorId}
                  className="group/row flex h-9 items-center gap-2 rounded-md px-2 text-sm"
                >
                  <ActorAvatar
                    actor={actorIdentity(member)}
                    presence={
                      member.type === "human" ? (presence[member.actorId] ?? "unknown") : undefined
                    }
                  />
                  <ActionTooltip label={member.name}>
                    <span
                      className="min-w-0 flex-1 truncate rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                      tabIndex={0}
                    >
                      {member.name}
                      <ActorKindSuffix actor={actorIdentity(member)} />
                    </span>
                  </ActionTooltip>
                  {renderMemberAction?.(member)}
                </li>
              )),
          ])}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function AddPeopleButton({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  return (
    <IconAction label="Add people and agents" onClick={onClick} aria-expanded={expanded}>
      <UserPlus />
    </IconAction>
  );
}

export function ConversationHeader({
  title,
  visibility,
  viewerId,
  members = [],
  organizations = [],
  addMembers,
  actions,
  renderMemberAction,
}: {
  title: ReactNode;
  visibility?: ConversationVisibility;
  viewerId?: string;
  members?: HeaderMember[];
  organizations?: ChannelOrganization[];
  addMembers?: ReactNode;
  actions?: ReactNode;
  renderMemberAction?: (member: HeaderMember) => ReactNode;
}) {
  const dm = visibility?.kind === "dm" || visibility?.kind === "agent_dm";
  const actorId = conversationPresenceActor(visibility?.kind, members, viewerId);
  const presence = useActorPresence(actorId ? [actorId] : [], "foreground");
  return (
    <PageHeader
      variant="pane"
      leading={<MobileBackButton label="Back to conversations" />}
      title={
        visibility?.kind === "agent_dm" ? (
          <>
            {title} <Tag>Agent DM</Tag>
          </>
        ) : (
          title
        )
      }
      icon={
        visibility && visibility.kind !== "channel" && members.length > 0 ? (
          <ConversationAvatar
            kind={visibility.kind}
            members={members}
            viewerId={viewerId}
            presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
          />
        ) : (
          visibility && <ConversationKindIcon {...visibility} />
        )
      }
      actions={
        <>
          {organizations.length > 1 && (
            <ConversationOrganizations organizations={organizations} members={members} />
          )}
          {members.length > 0 && !dm && (
            <MembersButton
              members={members}
              organizations={organizations}
              renderMemberAction={renderMemberAction}
            />
          )}
          {addMembers}
          {actions}
        </>
      }
    />
  );
}

/** The header of a record discussion: the record's icon and a link to the record. */
export function DiscussionHeader({
  icon,
  link,
  members,
  organizations,
  renderMemberAction,
  addMembers,
  actions,
}: {
  icon: ReactNode;
  link: ReactNode;
  members: HeaderMember[];
  organizations: ChannelOrganization[];
  renderMemberAction?: (member: HeaderMember) => ReactNode;
  addMembers?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <PageHeader
      variant="pane"
      title={link}
      icon={icon}
      actions={
        <>
          {members.length > 0 && (
            <MembersButton
              members={members}
              organizations={organizations}
              renderMemberAction={renderMemberAction}
            />
          )}
          {addMembers}
          {actions}
        </>
      }
    />
  );
}

export function ConversationSourceBar({
  icon,
  label,
  link,
}: {
  icon: ReactNode;
  label: string;
  link: ReactNode;
}) {
  return (
    <nav
      aria-label="Opened from"
      className="flex h-9 shrink-0 items-center gap-1.5 border-b px-4 text-xs text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {icon}
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 truncate text-foreground">{link}</span>
    </nav>
  );
}
