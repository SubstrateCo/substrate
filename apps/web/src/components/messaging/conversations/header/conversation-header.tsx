import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { membersByOwner } from "@substrate/contracts/messaging/members-by-owner";

import { useRef, useState, type ReactNode } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { conversationPresenceActor } from "../conversation-presence";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout";
import { PeopleFilter } from "@/components/people/people-list";
import { PersonRow } from "@/components/people/person-row";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMediaQuery } from "@/hooks/use-media-query";
import { actorIdentity } from "@/lib/actors/identity";
import type { ConversationVisibility } from "@/lib/messaging/conversations";
import { matchesPerson, peopleFilterThreshold } from "@/lib/people/people-list";
import { ChevronDown, Globe, Users } from "lucide-react";

type ChannelOrganization = {
  id: string;
  name: string;
  host: boolean;
  own: boolean;
};

function ownOrganizationFirst(organizations: readonly ChannelOrganization[]) {
  return [...organizations].sort((a, b) => Number(b.own) - Number(a.own));
}

export type HeaderMember = {
  actorId: string;
  userId: string | null;
  name: string;
  image?: string | null;
  avatar?: AgentAvatarCode | null;
  type: "human" | "agent";
  agentId?: string | null;
  ownerUserId?: string | null;
  external?: boolean;
  organizationId: string;
};

export const membersButtonSelector = "[data-conversation-members]";

export function MembersButton({
  members,
  organizations,
  memberRemoval,
}: {
  members: HeaderMember[];
  organizations: ChannelOrganization[];
  memberRemoval?: (member: HeaderMember) => { label: string; onRemove: () => void } | undefined;
}) {
  const label = `${members.length} ${members.length === 1 ? "member" : "members"}`;
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const presence = useActorPresence(
    open ? members.filter((member) => member.type === "human").map((member) => member.actorId) : [],
    "foreground",
  );
  const long = members.length > peopleFilterThreshold;
  const row = (member: HeaderMember) => (
    <PersonRow
      key={member.actorId}
      actor={actorIdentity(member)}
      presence={member.type === "human" ? (presence[member.actorId] ?? "unknown") : undefined}
      remove={memberRemoval?.(member)}
    />
  );
  const groups = ownOrganizationFirst(organizations).flatMap((org) => {
    const owners = membersByOwner(
      members.filter((member) => member.organizationId === org.id),
      (member) => !long || matchesPerson(member, query),
    );
    return owners.length ? [{ org, owners }] : [];
  });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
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
        className="w-80"
        aria-label="Members"
        onOpenAutoFocus={(event) => {
          if (long) return;
          event.preventDefault();
          list.current?.focus();
        }}
      >
        <div className="grid gap-2 border-b px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          {long && <PeopleFilter label="Filter members" value={query} onChange={setQuery} />}
        </div>
        <ul ref={list} tabIndex={-1} className="max-h-80 overflow-y-auto p-1 outline-none">
          {groups.flatMap(({ org, owners }) => [
            <li key={org.id} className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
              {org.name}
              {org.own && " · Your organization"}
            </li>,
            ...owners.flatMap(({ member, agents }) => [
              row(member),
              ...(agents.length
                ? [
                    <li key={`${member.actorId}:agents`}>
                      {/* Each agent hangs off an elbow from its owner's avatar; the line continues
                          past every agent but the last. */}
                      <ul
                        aria-label={`Agents of ${member.name}`}
                        className="ml-7 [&>li]:relative [&>li]:before:absolute [&>li]:before:-top-2 [&>li]:before:-left-1.5 [&>li]:before:h-7 [&>li]:before:w-3 [&>li]:before:rounded-bl-md [&>li]:before:border-b [&>li]:before:border-l [&>li]:before:border-border [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:inset-y-0 [&>li:not(:last-child)]:after:-left-1.5 [&>li:not(:last-child)]:after:border-l [&>li:not(:last-child)]:after:border-border"
                      >
                        {agents.map((agent) => row(agent))}
                      </ul>
                    </li>,
                  ]
                : []),
            ]),
          ])}
          {!groups.length && (
            <li role="status" className="px-2 py-3 text-sm text-muted-foreground">
              No one matches.
            </li>
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function ConversationOrganizations({
  organizations,
  members,
}: {
  organizations: ChannelOrganization[];
  members: { organizationId: string }[];
}) {
  const wide = useMediaQuery("(min-width: 768px)");
  const ordered = ownOrganizationFirst(organizations);
  return (
    <Popover>
      <ActionTooltip label="Organizations">
        <PopoverTrigger asChild>
          <Button variant="disclosure" size={wide ? "sm" : "icon-sm"} aria-label="Organizations">
            <Globe aria-hidden="true" />
            <span className="max-md:hidden">Organizations</span>
            <ChevronDown aria-hidden="true" data-icon="inline-end" className="max-md:hidden" />
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        variant="reference"
        align="end"
        className="w-80"
        aria-label="Organizations in this channel"
      >
        <p className="px-4 pt-4 pb-1 text-xs font-medium text-muted-foreground">
          Organizations in this channel
        </p>
        <ul className="max-h-80 space-y-1 overflow-y-auto p-2">
          {ordered.map((org) => {
            const count = members.filter((member) => member.organizationId === org.id).length;
            return (
              <li key={org.id} className="px-2 py-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 font-medium wrap-break-word">{org.name}</span>
                  {org.host && <Tag>Host</Tag>}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {org.own ? "Your organization" : "Connected organization"} · {count}{" "}
                  {count === 1 ? "member" : "members"}
                </p>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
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
  memberRemoval,
}: {
  title: ReactNode;
  visibility?: ConversationVisibility;
  viewerId?: string;
  members?: HeaderMember[];
  organizations?: ChannelOrganization[];
  addMembers?: ReactNode;
  actions?: ReactNode;
  memberRemoval?: (member: HeaderMember) => { label: string; onRemove: () => void } | undefined;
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
          visibility && (
            // Only these two: the pane passes the whole conversation, whose other fields would
            // reach the icon's <svg> as attributes.
            <ConversationKindIcon kind={visibility.kind} private={visibility.private} />
          )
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
              memberRemoval={memberRemoval}
            />
          )}
          {addMembers}
          {actions}
        </>
      }
    />
  );
}
