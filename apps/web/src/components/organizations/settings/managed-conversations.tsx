import type { ConversationKind } from "@substrate/contracts/messaging/input";

import { useQuery } from "@tanstack/react-query";

import { useMemo, useRef, useState } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { RowActions } from "@/components/layout/actions/row-actions";
import { PageSection, PageToolbar } from "@/components/layout/page-layout";
import { ConversationActionsMenu } from "@/components/messaging/conversations/actions/conversation-actions-menu";
import { DeleteConversationDialog } from "@/components/messaging/conversations/actions/delete-conversation-dialog";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
/* oxlint-disable deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */
import { Pressable } from "@/components/ui/pressable";
import { actorIdentity } from "@/lib/actors/identity";
import { conversationLabel } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import {
  deleteImpactQueryOptions,
  managedConversationsQueryOptions,
  managedMembersOptions,
} from "@/queries/messaging/options";
import { Hash, LockKeyhole, Users } from "lucide-react";
import { toast } from "sonner";

interface ManagedConversationRow {
  id: string;
  kind: ConversationKind;
  name: string | null;
  private: boolean;
  ownerName: string;
  memberCount: number;
}

export function ManagedConversations({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedConversationsQueryOptions(organizationId));
  const [search, setSearch] = useState("");
  const columns = useMemo(() => managedColumns(organizationId), [organizationId]);
  const fallback = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<string>(fallback);
  const { remove } = useConversationManagement(organizationId);
  const impact = useQuery(deleteImpactQueryOptions(organizationId, dialog ?? undefined));
  const resource = resourceState(list);
  const onRetry = () => void list.refetch();
  const target = resource.data?.find((row) => row.id === dialog);
  const rows = resource.data?.filter((row) =>
    `${row.name ?? "Group message"} ${row.ownerName}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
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
    <PageSection>
      <p className="shrink-0 text-sm text-muted-foreground">
        View owners and members, or delete channels and group messages. Only resource owners can
        change membership.
      </p>
      <PageToolbar>
        <div className="flex w-full min-w-0 sm:w-72">
          <Input
            type="search"
            aria-label="Search conversations"
            placeholder="Search conversations or owners…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {rows && (
          <span className="ml-auto text-sm text-muted-foreground">
            {rows.length} {rows.length === 1 ? "conversation" : "conversations"}
          </span>
        )}
      </PageToolbar>
      <div ref={fallback} tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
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
          <AppTable
            key={search}
            name="Channels and group messages"
            columns={columns}
            data={rows ?? []}
            pagination={{ mode: "client", pageSize: 10 }}
            getRowId={(row) => row.id}
            empty={{
              variant: "compact",
              icon: Hash,
              title: search.trim() ? "No matching conversations" : "No channels or group messages",
              description: search.trim()
                ? "Try another conversation or owner name."
                : "Channels and group messages people create in this organization appear here.",
            }}
            rowActions={{
              alwaysVisible: true,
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
                  <RowActions label={`${conversationName(row)} actions`} alwaysVisible>
                    {actions(row)}
                  </RowActions>
                </div>
                <dl className="grid grid-cols-3 items-center gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Owner</dt>
                  <dd className="col-span-2 wrap-anywhere">{row.ownerName}</dd>
                  <dt className="text-muted-foreground">Members</dt>
                  <dd className="col-span-2">
                    <MemberSummary organizationId={organizationId} row={row} />
                  </dd>
                </dl>
              </>
            )}
          />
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
    </PageSection>
  );
}

function KindIcon({ row }: { row: ManagedConversationRow }) {
  const className = "size-4 shrink-0 text-muted-foreground";
  if (row.kind === "group") return <Users className={className} aria-label="Group message" />;
  if (row.private) return <LockKeyhole className={className} aria-label="Private channel" />;
  return <Hash className={className} aria-label="Public channel" />;
}

/** The member count; the people load when the list opens. */
function MemberSummary({
  organizationId,
  row,
}: {
  organizationId: string;
  row: ManagedConversationRow;
}) {
  const [open, setOpen] = useState(false);
  const members = useQuery({ ...managedMembersOptions(organizationId, row.id), enabled: open });
  const label = `${row.memberCount} ${row.memberCount === 1 ? "member" : "members"}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span className="grid w-fit max-w-full min-w-0 grid-cols-1">
        <PopoverTrigger asChild>
          <Pressable focusShape="control" aria-label={`View ${label}`}>
            <span className="flex items-center gap-2 rounded-md text-sm text-muted-foreground">
              <Users className="size-4 shrink-0" aria-hidden />
              <span className="whitespace-nowrap tabular-nums">{label}</span>
            </span>
          </Pressable>
        </PopoverTrigger>
      </span>
      <PopoverContent align="start" collisionPadding={8}>
        <p className="px-2 text-sm font-medium">Members</p>
        {members.error ? (
          <ErrorState
            variant="inline"
            title="Couldn't load members"
            onRetry={() => void members.refetch()}
          />
        ) : (
          <ul
            aria-label="Conversation members"
            aria-busy={members.isPending}
            className="max-h-64 space-y-1 overflow-y-auto"
          >
            {members.data?.map((person) => {
              const actor = actorIdentity(person);
              return (
                <li key={person.actorId} className="flex items-center gap-2 rounded-md px-2 py-1">
                  <ActorAvatar actor={actor} />
                  <span className="min-w-0 flex-1 text-sm wrap-anywhere">{person.name}</span>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function conversationName(row: ManagedConversationRow) {
  return row.name ?? "Group message";
}

const column = createAppColumnHelper<ManagedConversationRow>();

const managedColumns = (organizationId: string) =>
  column.columns([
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
    column.accessor((row) => row.memberCount, {
      id: "members",
      header: "Members",
      meta: { width: "w-44", controls: true },
      cell: ({ row }) => <MemberSummary organizationId={organizationId} row={row.original} />,
    }),
  ]);
