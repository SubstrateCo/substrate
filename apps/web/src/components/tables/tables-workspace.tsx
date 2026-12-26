import { tableFormSchema } from "@substrate/contracts/tables/forms";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, linkOptions, useNavigate } from "@tanstack/react-router";

import { useMemo, useState } from "react";

import {
  matchesRowsFilter,
  rowsFilterFromSearch,
  rowsSearchFromFilter,
  tableListFilterFields,
} from "./list-filters";
import { TableRelationships } from "./relationships-map";
import { RowDetailsContent } from "./row-details";
import { TablePane } from "./table-pane";
import { mutateTables, type getTableRow, type listTables } from "@/api/tables/requests";
import { AppTable, createAppColumnHelper, tableLink as linkClass } from "@/components/data-table";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar } from "@/components/filters";
import {
  PageBody,
  PageContent,
  PageLayout,
  PageMobileBackButton,
  PageSection,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarNav,
  PageToolbar,
  PageView,
} from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { RecordSidebarGroups } from "@/components/record-sidebar/record-sidebar-groups";
import { useRecordGroupDialog } from "@/components/record-sidebar/use-record-group-dialog";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { recordLink, tableLink } from "@/lib/navigation/record-links";
import { resourceState, type ResourceState } from "@/lib/resource-state";
import { queryKeys } from "@/queries/keys";
import { useTableDetail } from "@/queries/tables/detail";
import {
  tablePeopleQueryOptions,
  tableQueryOptions,
  tableRowQueryOptions,
  tablesQueryOptions,
} from "@/queries/tables/options";
import { ArrowLeft, GitBranch, List, Monitor, Plus, Search, Table2 } from "lucide-react";

type Selection = { tableId?: string; rowId?: string; viewId?: string };

const column = createAppColumnHelper<Awaited<ReturnType<typeof listTables>>[number]>();
const overviewLink = (organizationId: string, query: string, rows?: string) =>
  linkOptions({
    to: "/tables",
    search: {
      workspaceId: organizationId,
      overview: true,
      relationships: undefined,
      search: query || undefined,
      rows,
    },
  });
const listColumns = (organizationId: string, query: string, rows?: string) =>
  column.columns([
    column.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <Link
          {...tableLink(organizationId, row.original.entityId)}
          search={{
            ...overviewLink(organizationId, query, rows).search,
            tableId: row.original.entityId,
          }}
          className={linkClass}
          title={row.original.name}
        >
          {row.original.name}
        </Link>
      ),
    }),
    column.accessor("rowCount", {
      header: "Rows",
      cell: ({ getValue }) => getValue().toLocaleString(),
      meta: { align: "end", width: "w-28" },
    }),
  ]);

export function TablesWorkspace({
  query,
  rows,
  overview,
  relationships = false,
  ...selection
}: Selection & { query: string; rows?: string; overview?: boolean; relationships?: boolean }) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const desktop = useMinWidth("md");
  const hasSelection = Boolean(selection.tableId || selection.rowId);
  const showOverview = overview ?? Boolean(query || rows);
  const allTables = overviewLink(organizationId, query, rows);
  const groupDialog = useRecordGroupDialog();
  const tables = useQuery(tablesQueryOptions(organizationId));
  const [archived, setArchived] = useState(false);
  const state = resourceState(tables);
  const row = useQuery(tableRowQueryOptions(organizationId, selection.rowId));
  const rowState = resourceState(row);
  const selectedId = rowState.data?.tableEntityId ?? selection.tableId;
  const [requestId, setRequestId] = useState<string>();
  const create = useMutation({
    mutationFn: (input: { name: string; requestId: string }) =>
      mutateTables({ data: { action: "createTable", organizationId, ...input, columns: [] } }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: tablesQueryOptions(organizationId).queryKey });
      if ("entityId" in result) {
        setRequestId(undefined);
        await navigate(tableLink(organizationId, result.entityId));
      }
    },
  });
  const openCreate = () => {
    create.reset();
    setRequestId(crypto.randomUUID());
  };
  return (
    <PageLayout
      id="tables"
      aria-label="Tables application"
      mobileNavigation
      mobileView={relationships || hasSelection || showOverview ? "content" : "sidebar"}
      onMobileBack={() =>
        relationships
          ? void navigate(allTables)
          : void navigate({
              ...allTables,
              search: { ...allTables.search, overview: hasSelection && showOverview },
              resetScroll: false,
            })
      }
    >
      <PageSidebar aria-label="Tables">
        <PageSidebarHeader
          title="Tables"
          actions={
            <>
              {!desktop && groupDialog.mobileAction}
              <IconAction
                label="Relationship map"
                aria-pressed={relationships}
                onClick={() =>
                  void navigate({
                    to: "/tables",
                    search: { ...allTables.search, overview: undefined, relationships: true },
                  })
                }
              >
                <GitBranch aria-hidden="true" />
              </IconAction>
              <IconAction label="New table" onClick={openCreate}>
                <Plus aria-hidden="true" />
              </IconAction>
            </>
          }
        />
        <PageSidebarContent>
          <PageSidebarNav
            label="Tables navigation"
            items={[
              {
                key: "all",
                label: "All tables",
                icon: Table2,
                link: {
                  ...allTables,
                  activeOptions: { exact: true, explicitUndefined: true },
                },
                current: !hasSelection && !relationships && (desktop || showOverview),
              },
            ]}
          />
          <RecordSidebarGroups
            dialog={groupDialog}
            entityType="table"
            selectedId={relationships ? undefined : selectedId}
            selectedChildId={relationships ? undefined : selection.viewId}
            items={(state.data ?? [])
              .filter((table) => table.archived === archived || table.entityId === selectedId)
              .map((table) => ({
                id: table.entityId,
                name: table.name,
                icon: <Table2 aria-hidden="true" />,
                link: {
                  ...tableLink(organizationId, table.entityId),
                  activeOptions: { exact: true, explicitUndefined: true },
                  search: { ...allTables.search, overview: false, tableId: table.entityId },
                },
                children: table.views.map((view) => ({
                  id: view.id,
                  name: view.name,
                  icon: <List aria-hidden="true" />,
                  link: {
                    ...tableLink(organizationId, table.entityId),
                    activeOptions: { exact: true, explicitUndefined: true },
                    search: {
                      ...allTables.search,
                      overview: false,
                      tableId: table.entityId,
                      viewId: view.id,
                    },
                  },
                })),
              }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent>
        {relationships && desktop && (
          <TableRelationships
            key={organizationId}
            organizationId={organizationId}
            onClose={() => void navigate(allTables)}
          />
        )}
        {relationships && !desktop && (
          <PageBody
            variant="pane"
            header={
              <PageHeader
                title="Relationships"
                actions={
                  <Button variant="outline" size="sm" asChild>
                    <Link {...allTables}>
                      <ArrowLeft aria-hidden="true" />
                      Back to tables
                    </Link>
                  </Button>
                }
              />
            }
          >
            <ContentNotice
              icon={Monitor}
              title="View relationships on desktop"
              description="Open Tables on a desktop-sized window to explore the relationship map."
            />
          </PageBody>
        )}
        {!relationships && !hasSelection && (
          <TableList
            query={query}
            rows={rows}
            state={state}
            archived={archived}
            onArchivedChange={setArchived}
            onRetry={() => void tables.refetch()}
            onCreate={openCreate}
          />
        )}
        {!relationships && hasSelection && (
          <SelectedTable
            {...selection}
            query={query}
            rows={rows}
            rowState={rowState}
            tables={state.data ?? []}
            onRetryRow={() => void row.refetch()}
          />
        )}
      </PageContent>
      {requestId && (
        <NameDialog
          title="New table"
          description="A row name or title column is never required."
          saveLabel="Create table"
          field={{ id: "table-name", label: "Table name", maxLength: 200, autoFocus: true }}
          schema={tableFormSchema}
          requireName
          pending={create.isPending}
          error={create.error}
          onClose={() => setRequestId(undefined)}
          onSave={(name) => create.mutate({ name, requestId })}
        />
      )}
    </PageLayout>
  );
}

function TableList({
  query,
  rows,
  state,
  onRetry,
  onCreate,
  archived,
  onArchivedChange,
}: {
  query: string;
  rows?: string;
  state: ResourceState<Awaited<ReturnType<typeof listTables>>>;
  onRetry: () => void;
  onCreate: () => void;
  archived: boolean;
  onArchivedChange: (archived: boolean) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/tables/" });
  const updateList = (next: { search?: string; rows?: string }) =>
    void navigate({
      to: "/tables",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  const columns = useMemo(
    () => listColumns(organizationId, query, rows),
    [organizationId, query, rows],
  );
  const rowsFilter = {
    ...rowsFilterFromSearch(rows),
    ...(archived && { archived: { operator: "is" as const, values: ["true"] } }),
  };
  const name = query.trim().toLocaleLowerCase();
  const filtering = name !== "" || Boolean(rowsFilter.rows);
  const matches = (state.data ?? []).filter(
    (table) =>
      table.archived === archived &&
      table.name.toLocaleLowerCase().includes(name) &&
      matchesRowsFilter(table.rowCount, rowsFilter),
  );
  const defaultEmpty = archived
    ? {
        icon: Table2,
        title: "No archived tables",
        description: "Archived tables stay available here until you restore them.",
      }
    : {
        icon: Table2,
        title: "No tables yet",
        action: (
          <Button onClick={onCreate}>
            <Plus aria-hidden="true" />
            New table
          </Button>
        ),
      };
  const list = (
    <AppTable
      name="Tables"
      columns={columns}
      data={matches}
      getRowId={(table) => table.entityId}
      loading={state.status === "loading"}
      loadingMessage="Loading tables"
      empty={
        filtering
          ? {
              icon: Search,
              title: "No matching tables",
              description: "Try a different name or row count.",
            }
          : defaultEmpty
      }
    />
  );
  return (
    <PageView
      header={
        <PageHeader
          mobileSearch
          leading={<PageMobileBackButton label="Back to tables" />}
          title="Tables"
          actions={
            Boolean(state.data?.length) && (
              <Button size="sm" onClick={onCreate}>
                <Plus aria-hidden="true" />
                New table
              </Button>
            )
          }
        />
      }
    >
      <PageSection>
        <PageToolbar
          search={{
            label: "Search tables",
            value: query,
            onChange: (value) => updateList({ search: value || undefined }),
          }}
          filters={
            <FilterBar
              fields={tableListFilterFields}
              value={rowsFilter}
              onValueChange={(value) => {
                onArchivedChange(value.archived?.values.includes("true") ?? false);
                updateList({ rows: rowsSearchFromFilter(value) });
              }}
            />
          }
        />
        <ResourceBoundary state={state} name="tables" loading={list} onRetry={onRetry}>
          {() => list}
        </ResourceBoundary>
      </PageSection>
    </PageView>
  );
}

function SelectedTable({
  tableId,
  rowId,
  viewId,
  query,
  rows,
  rowState,
  onRetryRow,
  tables,
}: Selection & {
  query: string;
  rows?: string;
  rowState: ResourceState<Awaited<ReturnType<typeof getTableRow>>>;
  onRetryRow: () => void;
  tables: Awaited<ReturnType<typeof listTables>>;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const allTables = overviewLink(organizationId, query, rows);
  const selectedId = rowState.data?.tableEntityId ?? tableId;
  const detail = useTableDetail(organizationId, selectedId);
  const detailState = resourceState(detail);
  const leaveDeleted = async (deletedId: string) => {
    const list = tablesQueryOptions(organizationId).queryKey;
    client.setQueryData(list, (items) => items?.filter((table) => table.entityId !== deletedId));
    await navigate(allTables);
    client.removeQueries({
      queryKey: tableQueryOptions(organizationId, deletedId).queryKey,
      exact: true,
    });
    client.removeQueries({
      queryKey: tablePeopleQueryOptions(organizationId, deletedId).queryKey,
      exact: true,
    });
    client.removeQueries({
      queryKey: [...queryKeys.tables(organizationId), "rows", { tableId: deletedId }],
    });
    await client.invalidateQueries({ queryKey: list });
  };
  const table = (
    <ResourceBoundary state={detailState} name="table" onRetry={() => detail.refetch()}>
      {(data) => (
        <TablePane
          back={<PageMobileBackButton label="Back to tables" />}
          key={`${organizationId}:${data.table.entityId}:${viewId ?? ""}`}
          organizationId={organizationId}
          detail={data}
          tables={tables}
          viewId={viewId}
          onViewChange={(nextViewId) =>
            void navigate({
              to: "/tables",
              search: (previous) => ({ ...previous, viewId: nextViewId }),
              resetScroll: false,
            })
          }
          onOpenRow={(opened) =>
            void navigate(
              recordLink(organizationId, {
                entityType: "table_row",
                entityId: opened.entityId,
                location: opened.tableEntityId,
              }),
            )
          }
          onDeleted={() => void leaveDeleted(data.table.entityId)}
        />
      )}
    </ResourceBoundary>
  );
  return (
    <>
      {rowId ? (
        <ResourceBoundary state={rowState} name="row" onRetry={onRetryRow}>
          {() => table}
        </ResourceBoundary>
      ) : (
        table
      )}
      {rowId && rowState.data && detailState.data && (
        <PageSheet
          open
          onOpenChange={(open) => {
            if (!open) void navigate(tableLink(organizationId, selectedId));
          }}
          label="Table row"
        >
          <RowDetailsContent
            organizationId={organizationId}
            rowId={rowId}
            detail={detailState.data}
          />
        </PageSheet>
      )}
    </>
  );
}
