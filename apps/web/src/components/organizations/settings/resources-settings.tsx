import type { ConversationKind } from "@substrate/contracts/messaging/input";
import {
  managedResourceActions,
  managedResourceTypes,
  resourceActionLabels,
  type ManagedResource,
  type ResourceAction,
} from "@substrate/contracts/organizations/resources";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { RowData } from "@tanstack/react-table";

import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { AppTable, createAppColumnHelper } from "@/components/data-table";
import type { AppColumnDef } from "@/components/data-table/table";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar, type FilterField, type FilterValue } from "@/components/filters";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { PageSection, PageTabBar, PageToolbar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ConversationActionsMenu } from "@/components/messaging/conversations/actions/conversation-actions-menu";
import { DeleteConversationDialog } from "@/components/messaging/conversations/actions/delete-conversation-dialog";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
/* oxlint-disable deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */
import { Pressable } from "@/components/ui/pressable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { actorIdentity } from "@/lib/actors/identity";
import { conversationLabel } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import {
  deleteImpactQueryOptions,
  managedConversationsQueryOptions,
  managedMembersOptions,
} from "@/queries/messaging/options";
import { managedResourcesQueryOptions, useManageResource } from "@/queries/organizations/resources";
import {
  Archive,
  ArchiveRestore,
  Blocks,
  Hash,
  LockKeyhole,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

export function ResourcesSettings({ organizationId }: { organizationId: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <PageHeader
        title="Resources"
        description="Clean up workspace resources without joining them or gaining access to private content."
      />
      <Tabs defaultValue="resources" layout="fill" variant="line" contentLayout="column">
        <PageTabBar variant="inline">
          <TabsList aria-label="Resource management">
            <TabsTrigger value="resources">Workspace resources</TabsTrigger>
            <TabsTrigger value="conversations">Conversations</TabsTrigger>
          </TabsList>
        </PageTabBar>
        <TabsContent value="resources">
          <ManagedResources organizationId={organizationId} />
        </TabsContent>
        <TabsContent value="conversations">
          <ManagedConversations organizationId={organizationId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ManagedList<T extends RowData>({
  query,
  matches,
  searchPlaceholder,
  extraFilterKey = "",
  filteredExtra = false,
  filters,
  fallbackRef,
  columns,
  getRowId,
  getName,
  renderIcon,
  renderActions,
  renderMobileDetail,
  description,
  singular,
  plural,
  unavailable,
  icon,
  tableName,
  emptyTitle,
  emptyDescription,
  filteredDescription,
  children,
}: {
  query: UseQueryResult<T[]>;
  matches: (row: T, term: string) => boolean;
  searchPlaceholder?: string;
  extraFilterKey?: string;
  filteredExtra?: boolean;
  filters?: ReactNode;
  fallbackRef: RefObject<HTMLDivElement | null>;
  columns: AppColumnDef<T>[];
  getRowId: (row: T) => string;
  getName: (row: T) => string;
  renderIcon?: (row: T) => ReactNode;
  renderActions: (row: T) => ReactNode;
  renderMobileDetail: (row: T) => ReactNode;
  description: string;
  singular: string;
  plural: string;
  unavailable: string;
  icon: LucideIcon;
  tableName: string;
  emptyTitle: string;
  emptyDescription: string;
  filteredDescription: string;
  children?: ReactNode;
}) {
  const [search, setSearch] = useState("");
  const resource = resourceState(query);
  const term = search.trim().toLowerCase();
  const rows = resource.data?.filter((row) => matches(row, term));
  const filtered = Boolean(term) || filteredExtra;
  return (
    <PageSection>
      <p className="shrink-0 text-sm text-muted-foreground">{description}</p>
      <PageToolbar
        search={{
          label: `Search ${plural}`,
          placeholder: searchPlaceholder ?? `Search ${plural}…`,
          value: search,
          onChange: setSearch,
        }}
        filters={filters}
        actions={
          rows && (
            <span className="text-sm text-muted-foreground">
              {rows.length} {rows.length === 1 ? singular : plural}
            </span>
          )
        }
      />
      <div ref={fallbackRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
        <ResourceBoundary
          state={resource}
          name={plural}
          unavailableDescription={unavailable}
          onRetry={() => void query.refetch()}
          loading={
            <div role="status" aria-label={`Loading ${plural}`}>
              <ContentNotice
                variant="compact"
                icon={icon}
                title={`Loading ${plural}`}
                description={emptyDescription}
              />
            </div>
          }
        >
          {() => (
            <AppTable
              key={`${search}:${extraFilterKey}`}
              name={tableName}
              columns={columns}
              data={rows ?? []}
              pagination={{ mode: "client", pageSize: 10 }}
              getRowId={getRowId}
              empty={{
                variant: "compact",
                icon,
                title: filtered ? `No matching ${plural}` : emptyTitle,
                description: filtered ? filteredDescription : emptyDescription,
              }}
              rowActions={{
                alwaysVisible: true,
                label: (row) => `${getName(row)} actions`,
                width: "w-24",
                render: renderActions,
              }}
              renderMobileRow={(row) => (
                <>
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    {renderIcon?.(row)}
                    <p className="min-w-0 flex-1 font-medium wrap-anywhere">{getName(row)}</p>
                    <RowActions label={`${getName(row)} actions`} alwaysVisible>
                      {renderActions(row)}
                    </RowActions>
                  </div>
                  {renderMobileDetail(row)}
                </>
              )}
            />
          )}
        </ResourceBoundary>
      </div>
      {children}
    </PageSection>
  );
}

const actionIcons = { archive: Archive, restore: ArchiveRestore, delete: Trash2 };
type ResourceFilterId = "type" | "status";

const resourceFilterFields: FilterField<ResourceFilterId>[] = [
  {
    id: "type",
    label: "Type",
    kind: "option",
    icon: Blocks,
    multiple: true,
    options: managedResourceTypes.map((type) => ({ value: type, label: recordTypes[type].label })),
  },
  {
    id: "status",
    label: "Status",
    kind: "option",
    icon: Archive,
    options: [
      { value: "active", label: "Active" },
      { value: "archived", label: "Archived" },
    ],
  },
];

const resCol = createAppColumnHelper<ManagedResource>();
const resourceColumns = resCol.columns([
  resCol.accessor("name", {
    header: "Name",
    cell: ({ getValue }) => (
      <span className="block truncate font-medium" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  resCol.accessor((row) => recordTypes[row.type].label, {
    id: "type",
    header: "Type",
    meta: { width: "w-36" },
  }),
  resCol.accessor("archived", {
    header: "Status",
    meta: { width: "w-28" },
    cell: ({ getValue }) => <Tag>{getValue() ? "Archived" : "Active"}</Tag>,
  }),
]);

function resourceActionDescription(action: ResourceAction, type: ManagedResource["type"]) {
  if (action === "delete")
    return "This removes the resource and its contained records from the workspace. Linked records keep their own access. You are not added as a member.";
  if (action === "restore")
    return "The resource becomes active again. Existing access stays unchanged.";
  if (type === "project")
    return "The project and its tasks become read-only. Members keep their access. This does not give you access to its content.";
  if (type === "channel")
    return "History and access stay unchanged. Existing calls and agent work can finish. New activity is disabled. This does not give you access to its messages.";
  return "The resource moves to the archive. This does not give you access to its content.";
}

function ManagedResources({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedResourcesQueryOptions(organizationId));
  const [filters, setFilters] = useState<FilterValue<ResourceFilterId>>({});
  const manage = useManageResource(organizationId);
  const fallback = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<{ entityId: string; action: ResourceAction }>(fallback);
  const target = resourceState(list).data?.find((row) => row.entityId === dialog.value?.entityId);
  return (
    <ManagedList
      query={list}
      matches={(row, term) =>
        row.name.toLowerCase().includes(term) &&
        (!filters.type?.values.length || filters.type.values.includes(row.type)) &&
        (!filters.status?.values.length ||
          filters.status.values.includes(row.archived ? "archived" : "active"))
      }
      extraFilterKey={JSON.stringify(filters)}
      filteredExtra={Boolean(filters.type || filters.status)}
      filters={
        <FilterBar fields={resourceFilterFields} value={filters} onValueChange={setFilters} />
      }
      fallbackRef={fallback}
      columns={resourceColumns}
      getRowId={(row) => row.entityId}
      getName={(row) => row.name}
      description="Archive, restore or delete projects, CRM records, tables, interfaces and channels."
      singular="resource"
      plural="resources"
      unavailable="Organization admin access is required."
      icon={Blocks}
      tableName="Organization resources"
      emptyTitle="No resources"
      emptyDescription="Projects, CRM records, tables, interfaces and channels appear here."
      filteredDescription="Try another search or clear your filters."
      renderActions={(row) =>
        managedResourceActions(row).map((action) => {
          const Icon = actionIcons[action];
          return (
            <RowAction
              key={action}
              label={`${resourceActionLabels[action]} ${row.name}`}
              destructive={action === "delete"}
              onClick={() => {
                manage.reset();
                dialog.open({ entityId: row.entityId, action });
              }}
            >
              <Icon aria-hidden="true" />
            </RowAction>
          );
        })
      }
      renderMobileDetail={(row) => (
        <span className="text-sm text-muted-foreground">
          {recordTypes[row.type].label} · {row.archived ? "Archived" : "Active"}
        </span>
      )}
    >
      {target && dialog.value && (
        <ConfirmDialog
          title={`${resourceActionLabels[dialog.value.action]} ${target.name}?`}
          description={resourceActionDescription(dialog.value.action, target.type)}
          confirmLabel={resourceActionLabels[dialog.value.action]}
          destructive={dialog.value.action === "delete"}
          pending={manage.isPending}
          error={manage.error}
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() =>
            manage.mutate(
              { resource: target, action: dialog.value!.action },
              {
                onSuccess: () => {
                  toast.success("Resource updated");
                  dialog.close();
                },
              },
            )
          }
        />
      )}
    </ManagedList>
  );
}

interface ManagedConversationRow {
  id: string;
  kind: ConversationKind;
  name: string | null;
  private: boolean;
  ownerName: string;
  memberCount: number;
}

const conversationName = (row: ManagedConversationRow) => row.name ?? "Group message";
const deleteConversationLabel = (kind: ConversationKind) =>
  kind === "channel" ? "Delete channel" : "Delete group";

function ManagedConversations({ organizationId }: { organizationId: string }) {
  const list = useQuery(managedConversationsQueryOptions(organizationId));
  const columns = useMemo(() => conversationColumns(organizationId), [organizationId]);
  const fallback = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<string>(fallback);
  const { remove } = useConversationManagement(organizationId);
  const impact = useQuery(deleteImpactQueryOptions(organizationId, dialog.value ?? undefined));
  const target = resourceState(list).data?.find((row) => row.id === dialog.value);
  const name = target
    ? conversationLabel({ ...target, name: target.name ?? "this group message" })
    : "this group message";
  return (
    <ManagedList
      query={list}
      matches={(row, term) =>
        `${conversationName(row)} ${row.ownerName}`.toLowerCase().includes(term)
      }
      searchPlaceholder="Search conversations or owners…"
      fallbackRef={fallback}
      columns={columns}
      getRowId={(row) => row.id}
      getName={conversationName}
      renderIcon={(row) => <KindIcon row={row} />}
      description="View owners and members, or delete channels and group messages. Only resource owners can change membership."
      singular="conversation"
      plural="conversations"
      unavailable="Check that you still have access to this workspace."
      icon={Hash}
      tableName="Channels and group messages"
      emptyTitle="No channels or group messages"
      emptyDescription="Channels and group messages people create in this organization appear here."
      filteredDescription="Try another conversation or owner name."
      renderActions={(row) => (
        <ConversationActionsMenu
          deleteLabel={deleteConversationLabel(row.kind)}
          onDelete={() => dialog.open(row.id)}
        />
      )}
      renderMobileDetail={(row) => (
        <dl className="grid grid-cols-3 items-center gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Owner</dt>
          <dd className="col-span-2 wrap-anywhere">{row.ownerName}</dd>
          <dt className="text-muted-foreground">Members</dt>
          <dd className="col-span-2">
            <MemberSummary organizationId={organizationId} row={row} />
          </dd>
        </dl>
      )}
    >
      {dialog.value && target && (
        <DeleteConversationDialog
          name={name}
          deleteLabel={deleteConversationLabel(target.kind)}
          linkedWork={impact.data?.linkedWork}
          pending={remove.isPending}
          error={remove.error ?? impact.error}
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() =>
            remove.mutate(target.id, {
              onSuccess: () => {
                toast.success(`${name} deleted`);
                dialog.close();
              },
            })
          }
        />
      )}
    </ManagedList>
  );
}

function KindIcon({ row }: { row: ManagedConversationRow }) {
  const className = "size-4 shrink-0 text-muted-foreground";
  if (row.kind === "group") return <Users className={className} aria-label="Group message" />;
  if (row.private) return <LockKeyhole className={className} aria-label="Private channel" />;
  return <Hash className={className} aria-label="Public channel" />;
}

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
            {members.data?.map((person) => (
              <li key={person.actorId} className="flex items-center gap-2 rounded-md px-2 py-1">
                <ActorAvatar actor={actorIdentity(person)} />
                <span className="min-w-0 flex-1 text-sm wrap-anywhere">{person.name}</span>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

const convCol = createAppColumnHelper<ManagedConversationRow>();
const conversationColumns = (organizationId: string) =>
  convCol.columns([
    convCol.accessor(conversationName, {
      id: "conversation",
      header: "Conversation",
      cell: ({ row }) => (
        <span className="flex max-w-64 min-w-0 items-center gap-2">
          <KindIcon row={row.original} />
          <span className="truncate font-medium">{conversationName(row.original)}</span>
        </span>
      ),
    }),
    convCol.accessor("ownerName", {
      header: "Owner",
      cell: ({ getValue }) => (
        <span className="block truncate text-muted-foreground">{getValue()}</span>
      ),
    }),
    convCol.accessor((row) => row.memberCount, {
      id: "members",
      header: "Members",
      meta: { width: "w-44", controls: true },
      cell: ({ row }) => <MemberSummary organizationId={organizationId} row={row.original} />,
    }),
  ]);
