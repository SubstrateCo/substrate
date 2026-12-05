import type { ConversationKind } from "@substrate/contracts/messaging/input";

import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RowActions } from "@/components/layout/actions/row-actions";
import { SettingsSection } from "@/components/layout/settings-section";
import { ConversationActionsMenu } from "@/components/messaging/conversations/actions/conversation-actions-menu";
import { DeleteConversationDialog } from "@/components/messaging/conversations/actions/delete-conversation-dialog";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Pressable } from "@/components/ui/pressable";
import { actorIdentity } from "@/lib/actors/identity";
import { conversationLabel, type ConversationMember } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import {
  deleteImpactQueryOptions,
  managedConversationsQueryOptions,
} from "@/queries/messaging/options";
import { Hash, LockKeyhole, Users } from "lucide-react";
import { toast } from "sonner";

interface ManagedConversationRow {
  id: string;
  kind: ConversationKind;
  name: string | null;
  private: boolean;
  ownerName: string;
  members: ConversationMember[];
}

const shownAvatars = 3;

export function ManagedConversations({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedConversationsQueryOptions(organizationId));
  const fallback = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<string>(fallback);
  const { remove } = useConversationManagement(organizationId);
  const impact = useQuery(deleteImpactQueryOptions(organizationId, dialog ?? undefined));
  const resource = resourceState(list);
  const onRetry = () => void list.refetch();
  const target = resource.data?.find((row) => row.id === dialog);
  const name = target
    ? conversationLabel({ ...target, name: target.name ?? "this group message" })
    : "this group message";
  const deleteLabel = target?.kind === "channel" ? "Delete channel" : "Delete group";
  const actions = (row: ManagedConversationRow) => (
    <ConversationActionsMenu
      deleteLabel={row.kind === "channel" ? "Delete channel" : "Delete group"}
      onDelete={() => open(row.id)}
    />
  );
  return (
    <SettingsSection
      title="Conversations"
      description="Delete channels and group messages without reading them. Only resource owners can change membership."
    >
      <div ref={fallback} tabIndex={-1}>
        {resource.status === "unavailable" && (
          <ErrorState
            title="Conversations unavailable"
            description="Check that you still have access to this workspace."
          />
        )}
        {resource.status === "error" && (
          <ErrorState title="Couldn’t load conversations" onRetry={onRetry} />
        )}
        {resource.status === "loading" && (
          <div role="status" aria-label="Loading conversations">
            <ContentNotice
              variant="compact"
              icon={Hash}
              title="Loading conversations"
              description="Channels and group messages people create in this organization appear here."
            />
          </div>
        )}
        {resource.data && (
          <div className="space-y-3">
            {resource.status === "stale" && (
              <StaleNotice title="This list may be out of date." onRetry={onRetry} />
            )}
            <AppTable
              name="Channels and group messages"
              columns={columns}
              data={resource.data}
              getRowId={(row) => row.id}
              empty={{
                variant: "compact",
                icon: Hash,
                title: "No channels or group messages",
                description:
                  "Channels and group messages people create in this organization appear here.",
              }}
              rowActions={{
                label: (row) => `${conversationName(row)} actions`,
                width: "w-24",
                render: actions,
              }}
              renderMobileRow={(row) => (
                <>
                  <div className="flex min-w-0 items-center gap-2">
                    <KindIcon row={row} />
                    <p className="min-w-0 flex-1 font-medium wrap-anywhere">
                      {conversationName(row)}
                    </p>
                    <RowActions label={`${conversationName(row)} actions`}>
                      {actions(row)}
                    </RowActions>
                  </div>
                  <dl className="grid grid-cols-3 items-center gap-x-3 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">Owner</dt>
                    <dd className="col-span-2 wrap-anywhere">{row.ownerName}</dd>
                    <dt className="text-muted-foreground">Members</dt>
                    <dd className="col-span-2">
                      <MemberSummary members={row.members} />
                    </dd>
                  </dl>
                </>
              )}
            />
          </div>
        )}
      </div>
      {dialog && target && (
        <DeleteConversationDialog
          name={name}
          deleteLabel={deleteLabel}
          linkedWork={impact.data?.linkedWork}
          pending={remove.isPending}
          error={remove.error ?? impact.error}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={() =>
            remove.mutate(target.id, {
              onSuccess: () => {
                toast.success(`${name} deleted`);
                close();
              },
            })
          }
        />
      )}
    </SettingsSection>
  );
}

function KindIcon({ row }: { row: ManagedConversationRow }) {
  const className = "size-4 shrink-0 text-muted-foreground";
  if (row.kind === "group") return <Users className={className} aria-label="Group message" />;
  if (row.private) return <LockKeyhole className={className} aria-label="Private channel" />;
  return <Hash className={className} aria-label="Public channel" />;
}

function MemberSummary({ members }: { members: ConversationMember[] }) {
  const label = `${members.length} ${members.length === 1 ? "member" : "members"}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Pressable
          className="flex items-center gap-2 rounded-md text-sm text-muted-foreground"
          aria-label={`View ${label}`}
        >
          <span className="flex gap-0.5">
            {members.slice(0, shownAvatars).map((person) => (
              <ActorAvatar key={person.actorId} actor={actorIdentity(person)} />
            ))}
          </span>
          <span className="whitespace-nowrap tabular-nums">{label}</span>
        </Pressable>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8}>
        <p className="px-2 text-sm font-medium">Members</p>
        <ul aria-label="Conversation members" className="max-h-64 space-y-1 overflow-y-auto">
          {members.map((person) => {
            const actor = actorIdentity(person);
            return (
              <li key={person.actorId} className="flex items-center gap-2 rounded-md px-2 py-1">
                <ActorAvatar actor={actor} />
                <span className="min-w-0 flex-1 text-sm wrap-anywhere">{person.name}</span>
                <ActorKindTag actor={actor} />
                {person.external && <Tag>External</Tag>}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function conversationName(row: ManagedConversationRow) {
  return row.name ?? "Group message";
}

const column = createAppColumnHelper<ManagedConversationRow>();

const columns = column.columns([
  column.accessor(conversationName, {
    id: "conversation",
    header: "Conversation",
    cell: ({ row }) => (
      <span className="flex max-w-64 min-w-0 items-center gap-2">
        <KindIcon row={row.original} />
        <span className="truncate font-medium">{conversationName(row.original)}</span>
      </span>
    ),
  }),
  column.accessor("ownerName", {
    header: "Owner",
    cell: ({ getValue }) => (
      <span className="block truncate text-muted-foreground">{getValue()}</span>
    ),
  }),
  column.accessor((row) => row.members.length, {
    id: "members",
    header: "Members",
    meta: { width: "w-44", controls: true },
    cell: ({ row }) => <MemberSummary members={row.original.members} />,
  }),
]);
