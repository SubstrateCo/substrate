import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ActorType } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState, type ReactNode, type RefObject } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { conversationPresenceActor } from "../conversation-presence";
import { AgentWorkHeader } from "@/components/agent-work/conversation/header-activity";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { OwnedAgentsList } from "@/components/people/owned-agents-list";
import { PeopleFilter } from "@/components/people/people-list";
import { PersonRow } from "@/components/people/person-row";
import { CallMark } from "@/components/presence/call-mark";
import { useActorCalls, useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMediaQuery } from "@/hooks/use-media-query";
import { actorIdentity } from "@/lib/actors/identity";
import type { ConversationVisibility } from "@/lib/messaging/conversations";
import { membersByOwner } from "@/lib/messaging/members-by-owner";
import { matchesPerson, peopleFilterThreshold } from "@/lib/people/people-list";
import { resourceState } from "@/lib/resource-state";
import { conversationMembersOptions } from "@/queries/messaging/options";
import { cn } from "cn";
import { ChevronDown, Globe, UserPlus, Users } from "lucide-react";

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
  type: ActorType;
  agentId?: string | null;
  ownerUserId?: string | null;
  external?: boolean;
  organizationId: string;
};

export const membersButtonSelector = "[data-conversation-members]";

type Channel = { organizationId: string; conversationId: string; count: number };

/** Only mounted inside an open popover or sheet. The header already has the count. */
function ChannelRoster({
  channel,
  children,
}: {
  channel: Channel;
  children: (members: HeaderMember[]) => ReactNode;
}) {
  const query = useQuery(
    conversationMembersOptions(channel.organizationId, channel.conversationId),
  );
  const resource = resourceState(query);
  if (resource.data) return children(resource.data);
  if (resource.status === "loading")
    return <LoadingState variant="compact" label="Loading members" />;
  return <ErrorState title="Couldn’t load members" onRetry={() => void query.refetch()} />;
}

type MemberListProps = {
  channel?: Channel;
  members: HeaderMember[];
  organizations: ChannelOrganization[];
  memberRemoval?: (member: HeaderMember) => { label: string; onRemove: () => void } | undefined;
  onInvite?: (trigger?: HTMLElement | null) => void;
};

const memberCountLabel = (count: number) => `${count} ${count === 1 ? "member" : "members"}`;

export function MembersButton(props: MemberListProps) {
  const { members } = props;
  const count = props.channel?.count ?? members.length;
  const list = useRef<HTMLUListElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const inviting = useRef(false);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <ActionTooltip label="Members">
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            variant="disclosure"
            size="sm"
            aria-label={`Members, ${memberCountLabel(count)}`}
            data-conversation-members=""
          >
            <Users aria-hidden="true" />
            <span className="tabular-nums">{count}</span>
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        variant="reference"
        align="end"
        className="w-80"
        aria-label="Members"
        onCloseAutoFocus={(event) => {
          if (!inviting.current) return;
          inviting.current = false;
          event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          if (count > peopleFilterThreshold || !list.current) return;
          event.preventDefault();
          list.current.focus();
        }}
      >
        {/* A sheet body scrolls itself; the popover limits the list's height. */}
        <MemberList
          {...props}
          onInvite={
            props.onInvite &&
            (() => {
              inviting.current = true;
              setOpen(false);
              props.onInvite?.(trigger.current);
            })
          }
          listRef={list}
          listClassName="max-h-80 overflow-y-auto"
        />
      </PopoverContent>
    </Popover>
  );
}

/** The member list in a sheet, for the mobile header's menu. */
export function MembersSheet({
  open,
  onOpenChange,
  ...props
}: MemberListProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <PageSheet open={open} onOpenChange={onOpenChange} label="Members" transient>
      <PageSheetHeader title="Members" />
      <PageSheetBody className="p-0">{open && <MemberList {...props} />}</PageSheetBody>
    </PageSheet>
  );
}

type ListProps = MemberListProps & {
  listRef?: RefObject<HTMLUListElement | null>;
  listClassName?: string;
};

function MemberList(props: ListProps) {
  if (!props.channel) return <MemberRows {...props} />;
  return (
    <ChannelRoster channel={props.channel}>
      {(members) => <MemberRows {...props} members={members} />}
    </ChannelRoster>
  );
}

function MemberRows({
  members,
  organizations,
  memberRemoval,
  onInvite,
  listRef,
  listClassName,
}: ListProps) {
  const [query, setQuery] = useState("");
  // Mounted only while the list is open, so presence is watched only then.
  const people = members
    .filter((member) => member.type === "human")
    .map((member) => member.actorId);
  const presence = useActorPresence(people, "foreground");
  const calls = useActorCalls(people);
  const long = members.length > peopleFilterThreshold;
  const row = (member: HeaderMember) => (
    <PersonRow
      key={member.actorId}
      actor={actorIdentity(member)}
      presence={member.type === "human" ? (presence[member.actorId] ?? "unknown") : undefined}
      inCall={!!calls[member.actorId]}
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
    <>
      {long && (
        <div className="grid gap-2 border-b px-3 py-2">
          <PeopleFilter label="Filter members" value={query} onChange={setQuery} />
        </div>
      )}
      <ul
        ref={listRef}
        tabIndex={-1}
        className={cn("p-1 outline-none [&_[data-slot=item]]:py-1.5", listClassName)}
      >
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
                    <OwnedAgentsList ownerName={member.name}>
                      {agents.map((agent) => row(agent))}
                    </OwnedAgentsList>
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
      {onInvite && (
        <div className="border-t p-1">
          <Button variant="ghost" className="w-full justify-start" onClick={() => onInvite()}>
            <UserPlus aria-hidden="true" />
            Invite people and agents
          </Button>
        </div>
      )}
    </>
  );
}

type OrganizationListProps = {
  channel?: Channel;
  organizations: ChannelOrganization[];
  members: { organizationId: string }[];
};

function ConversationOrganizations(props: OrganizationListProps) {
  return (
    <Popover>
      <ActionTooltip label="Organizations">
        <PopoverTrigger asChild>
          <Button variant="disclosure" size="sm" aria-label="Organizations">
            <Globe aria-hidden="true" />
            Organizations
            <ChevronDown aria-hidden="true" data-icon="inline-end" />
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        variant="reference"
        align="end"
        className="w-80"
        aria-label="Organizations in this channel"
      >
        <OrganizationList {...props} />
      </PopoverContent>
    </Popover>
  );
}

/** The channel's organizations in a sheet, for the mobile header's menu. */
export function OrganizationsSheet({
  open,
  onOpenChange,
  ...props
}: OrganizationListProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <PageSheet open={open} onOpenChange={onOpenChange} label="Organizations" transient>
      <PageSheetHeader title="Organizations" />
      <PageSheetBody className="p-0">{open && <OrganizationList {...props} />}</PageSheetBody>
    </PageSheet>
  );
}

function OrganizationList({ organizations, members, channel }: OrganizationListProps) {
  if (channel)
    return (
      <ChannelRoster channel={channel}>
        {(rows) => <OrganizationList organizations={organizations} members={rows} />}
      </ChannelRoster>
    );
  return (
    <ul className="max-h-80 space-y-1 overflow-y-auto p-2">
      {ownOrganizationFirst(organizations).map((org) => {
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
  );
}

export function ConversationHeader({
  title,
  channel,
  visibility,
  viewerId,
  members = [],
  organizations = [],
  addMembers,
  onInvite,
  actions,
  memberRemoval,
}: {
  title: ReactNode;
  channel?: Channel;
  visibility?: ConversationVisibility;
  viewerId?: string;
  members?: HeaderMember[];
  organizations?: ChannelOrganization[];
  addMembers?: ReactNode;
  onInvite?: MemberListProps["onInvite"];
  actions?: ReactNode;
  memberRemoval?: (member: HeaderMember) => { label: string; onRemove: () => void } | undefined;
}) {
  // On mobile the pane moves these controls into its More menu, so the name keeps the room.
  const wide = useMediaQuery("(min-width: 768px)");
  const dm = visibility?.kind === "dm" || visibility?.kind === "agent_dm";
  const actorId = conversationPresenceActor(visibility?.kind, members, viewerId);
  const presence = useActorPresence(actorId ? [actorId] : [], "foreground");
  const calls = useActorCalls(actorId ? [actorId] : []);
  let heading = title;
  if (actorId && calls[actorId])
    heading = (
      <>
        {title} <CallMark />
      </>
    );
  return (
    <PageHeader
      variant="pane"
      leading={<MobileBackButton label="Back to conversations" />}
      title={heading}
      icon={
        visibility && visibility.kind !== "channel" && members.length > 0 ? (
          <ConversationAvatar
            kind={visibility.kind}
            members={members}
            viewerId={viewerId}
            presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
          />
        ) : (
          visibility && <ConversationKindIcon kind={visibility.kind} private={visibility.private} />
        )
      }
      actions={
        <>
          <AgentWorkHeader threadId={null} />
          {wide && organizations.length > 1 && (
            <ConversationOrganizations
              channel={channel}
              organizations={organizations}
              members={members}
            />
          )}
          {wide && (channel?.count ?? members.length) > 0 && !dm && (
            <MembersButton
              channel={channel}
              members={members}
              organizations={organizations}
              memberRemoval={memberRemoval}
              onInvite={onInvite}
            />
          )}
          {wide && dm && addMembers}
          {actions}
        </>
      }
    />
  );
}
