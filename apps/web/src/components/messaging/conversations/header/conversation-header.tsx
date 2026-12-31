import { isDirectConversation } from "@substrate/contracts/messaging/input";
import { personFilter } from "@substrate/contracts/people/picker";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState, type ReactNode, type RefObject } from "react";

import { ConversationAvatar } from "../conversation-avatar";
import { ConversationKindIcon } from "../conversation-kind-icon";
import { conversationPresenceActor } from "../sidebar/sidebar-groups";
import { AgentWorkHeader } from "@/components/agent-work/conversation/header-activity";
import { MobileActivityTarget } from "@/components/agent-work/mobile-activity-target";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ButtonContent } from "@/components/feedback/actions/button-content";
import { Tag } from "@/components/feedback/badges/tag";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageMobileBackButton } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { OwnedAgentsList } from "@/components/people/owned-agents-list";
import { PeopleFilter } from "@/components/people/people-list";
import { PersonRow } from "@/components/people/person-row";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { ControlTarget } from "@/components/ui/control-target";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { actorIdentity } from "@/lib/actors/identity";
import type { Conversation, ConversationVisibility } from "@/lib/messaging/conversations";
import { membersByOwner } from "@/lib/messaging/members-by-owner";
import { peopleFilterThreshold } from "@/lib/people/people-list";
import { resourceState } from "@/lib/resource-state";
import { conversationMembersOptions } from "@/queries/messaging/options";
import { cn } from "cn";
import { ChevronDown, Globe, UserPlus, Users } from "lucide-react";

export type HeaderMember = Conversation["members"][number];

type Channel = { organizationId: string; conversationId: string; count: number };

type MemberListProps = {
  channel?: Channel;
  members: HeaderMember[];
  organizations: Conversation["organizations"];
  memberRemoval?: (member: HeaderMember) => { label: string; onRemove: () => void } | undefined;
  onInvite?: (trigger?: HTMLElement | null) => void;
};

const ownOrganizationFirst = (organizations: Conversation["organizations"]) =>
  [...organizations].sort((a, b) => Number(b.own) - Number(a.own));

const memberCountLabel = (count: number) => `${count} ${count === 1 ? "member" : "members"}`;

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

export function MembersButton(props: MemberListProps) {
  const count = props.channel?.count ?? props.members.length;
  const list = useRef<HTMLUListElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { later, onCloseAutoFocus } = useAfterClose();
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
        width="wide"
        aria-label="Members"
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          if (count > peopleFilterThreshold || !list.current) return;
          event.preventDefault();
          list.current.focus();
        }}
      >
        <MemberList
          {...props}
          onInvite={
            props.onInvite &&
            (() => {
              later(() => {});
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

const peopleSheets = [
  { id: "members", title: "Members", List: MemberList },
  { id: "organizations", title: "Organizations", List: OrganizationList },
] as const;

export function ConversationPeopleSheets({
  panel,
  onOpenChange,
  ...props
}: MemberListProps & {
  panel?: "members" | "organizations" | "links";
  onOpenChange: (open: boolean) => void;
}) {
  return peopleSheets.map(({ id, title, List }) => (
    <PageSheet key={id} open={panel === id} onOpenChange={onOpenChange} label={title} transient>
      <PageSheetHeader title={title} />
      <PageSheetBody>{panel === id && <List {...props} />}</PageSheetBody>
    </PageSheet>
  ));
}

type ListProps = MemberListProps & {
  listRef?: RefObject<HTMLUListElement | null>;
  listClassName?: string;
};

function MemberList(props: ListProps) {
  return props.channel ? (
    <ChannelRoster channel={props.channel}>
      {(members) => <MemberRows {...props} members={members} />}
    </ChannelRoster>
  ) : (
    <MemberRows {...props} />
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
  const people = members.filter((m) => m.type === "human").map((m) => m.actorId);
  const presence = useActorPresence(people, "foreground");
  const long = members.length > peopleFilterThreshold;
  const row = (member: HeaderMember) => (
    <PersonRow
      key={member.actorId}
      actor={actorIdentity(member)}
      presence={member.type === "human" ? (presence[member.actorId] ?? "unknown") : undefined}
      remove={memberRemoval?.(member)}
    />
  );
  const matches = personFilter(long ? query : "");
  const groups = ownOrganizationFirst(organizations).flatMap((org) => {
    const owners = membersByOwner(
      members.filter((m) => m.organizationId === org.id),
      matches,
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
      <ul ref={listRef} tabIndex={-1} className={cn("p-1 outline-none", listClassName)}>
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
                    <OwnedAgentsList ownerName={member.name}>{agents.map(row)}</OwnedAgentsList>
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
        <div className="grid grid-cols-1 border-t p-1">
          <Button variant="ghost" onClick={() => onInvite()}>
            <ButtonContent>
              <UserPlus aria-hidden="true" /> Invite people and agents
            </ButtonContent>
          </Button>
        </div>
      )}
    </>
  );
}

type OrganizationListProps = Pick<MemberListProps, "organizations" | "members" | "channel">;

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
        const count = members.filter((m) => m.organizationId === org.id).length;
        return (
          <li key={org.id} className="px-2 py-2">
            <div className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 font-medium wrap-break-word">{org.name}</span>
              {org.host && <Tag>Host</Tag>}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {org.own ? "Your organization" : "Connected organization"} · {memberCountLabel(count)}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function HeaderDmAvatar({
  kind,
  members,
  viewerId,
  actorId,
}: {
  kind: Conversation["kind"];
  members: HeaderMember[];
  viewerId?: string;
  actorId: string;
}) {
  const presence = useActorPresence([actorId], "foreground");
  return (
    <ConversationAvatar
      kind={kind}
      members={members}
      viewerId={viewerId}
      presence={presence[actorId] ?? "unknown"}
    />
  );
}

function HeaderConversationIcon({
  visibility,
  members,
  viewerId,
  actorId,
}: {
  visibility: ConversationVisibility;
  members: HeaderMember[];
  viewerId?: string;
  actorId?: string;
}) {
  if (visibility.kind === "channel" || members.length === 0) {
    return (
      <ConversationKindIcon
        kind={visibility.kind}
        private={visibility.private}
        className="size-4 shrink-0"
      />
    );
  }
  if (actorId) {
    return (
      <HeaderDmAvatar
        kind={visibility.kind}
        members={members}
        viewerId={viewerId}
        actorId={actorId}
      />
    );
  }
  return <ConversationAvatar kind={visibility.kind} members={members} viewerId={viewerId} />;
}

export function ConversationHeader({
  title,
  channel,
  visibility,
  viewerId,
  members = [],
  organizations = [],
  onInvite,
  actions,
  memberRemoval,
}: Partial<MemberListProps> & {
  title: ReactNode;
  channel?: Channel;
  visibility?: ConversationVisibility;
  viewerId?: string;
  actions?: ReactNode;
}) {
  const wide = useMinWidth("md");
  const dm = visibility && isDirectConversation(visibility.kind);
  const actorId = conversationPresenceActor(visibility?.kind, members, viewerId);
  return (
    <ControlTarget asChild mode="phone-icons" compactGroups>
      <PageHeader
        variant="pane"
        leading={<PageMobileBackButton label="Back to conversations" />}
        title={title}
        icon={
          visibility && (
            <HeaderConversationIcon
              visibility={visibility}
              members={members}
              viewerId={viewerId}
              actorId={actorId}
            />
          )
        }
        actions={
          <>
            <AgentWorkHeader threadId={null} />
            <MobileActivityTarget header="conversation" />
            {wide && organizations.length > 1 && (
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
                  width="wide"
                  aria-label="Organizations in this channel"
                >
                  <OrganizationList
                    channel={channel}
                    organizations={organizations}
                    members={members}
                  />
                </PopoverContent>
              </Popover>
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
            {actions}
          </>
        }
      />
    </ControlTarget>
  );
}
