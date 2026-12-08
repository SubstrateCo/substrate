import { tableFormSchema } from "@substrate/contracts/tables/forms";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useMemo, useRef, useState } from "react";

import {
  matchesRowsFilter,
  rowsFilterFromSearch,
  rowsSearchFromFilter,
  tableListFilterFields,
} from "./list-filters";
import { NameDialog } from "./name-dialog";
import { RowDetailsContent } from "./row-details";
import { TablePane } from "./table-pane";
import { mutateTables, type listTables } from "@/api/tables/requests";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar } from "@/components/filters";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import {
  CollectionToolbar,
  PageContent,
  PageLayout,
  PageSection,
} from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { AppTable, createAppColumnHelper, tableLink as linkClass } from "@/components/table";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, tableLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { queryKeys } from "@/queries/keys";
import { useTableDetail } from "@/queries/tables/detail";
import {
  tablePeopleQueryOptions,
  tableQueryOptions,
  tableRowQueryOptions,
  tablesQueryOptions,
} from "@/queries/tables/options";
import { Plus, Search, Table2 } from "lucide-react";

type TableListRow = Pick<
  Awaited<ReturnType<typeof listTables>>[number],
  "entityId" | "name" | "rowCount"
>;

const column = createAppColumnHelper<TableListRow>();

function listColumns(organizationId: string) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <Link
          {...tableLink(organizationId, row.original.entityId)}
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
}

function TableList({
  tables,
  loading,
  onCreate,
  query,
  rows,
}: {
  tables: TableListRow[];
  loading: boolean;
  onCreate: () => void;
  query: string;
  rows?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const columns = useMemo(() => listColumns(organizationId), [organizationId]);
  const rowsFilter = rowsFilterFromSearch(rows);
  const name = query.trim().toLocaleLowerCase();
  const filtering = name !== "" || !!rowsFilter.rows;
  const matches = tables.filter(
    (table) =>
      table.name.toLocaleLowerCase().includes(name) &&
      matchesRowsFilter(table.rowCount, rowsFilter),
  );
  return (
    <AppTable
      name="Tables"
      columns={columns}
      data={matches}
      getRowId={(table) => table.entityId}
      loading={loading}
      loadingMessage="Loading tables"
      empty={
        filtering
          ? {
              icon: Search,
              title: "No matching tables",
              description: "Try a different name or row count.",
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
            }
      }
    />
  );
}

export function TablesWorkspace({
  tableId,
  rowId,
  viewId,
  query,
  rows,
}: {
  tableId?: string;
  rowId?: string;
  viewId?: string;
  query: string;
  rows?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const navigateTables = useNavigate({ from: "/tables/" });
  const updateList = (next: { search?: string; rows?: string }) => {
    void navigateTables({
      to: "/tables",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  };
  const client = useQueryClient();
  const listing = !tableId && !rowId;
  const tables = useQuery({ ...tablesQueryOptions(organizationId), enabled: listing });
  const listState = resourceState(tables);
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  const rowState = resourceState(row);
  const selectedId = rowState.data?.tableEntityId ?? tableId;
  const detail = useTableDetail(organizationId, selectedId);
  const detailState = resourceState(detail);
  const [creating, setCreating] = useState(false);
  /** One create request per opened dialog, so a retry cannot create a second table. */
  const requestId = useRef("");
  const create = useMutation({
    mutationFn: (name: string) =>
      mutateTables({
        data: {
          action: "createTable",
          organizationId,
          requestId: requestId.current,
          name,
          columns: [],
        },
      }),
    onSuccess: async (result) => {
      // A new table changes only the list; other tables' rows and details stay as they are.
      await client.invalidateQueries({ queryKey: tablesQueryOptions(organizationId).queryKey });
      if ("entityId" in result) {
        setCreating(false);
        await navigate(tableLink(organizationId, result.entityId));
      }
    },
  });
  const openCreate = () => {
    requestId.current = crypto.randomUUID();
    create.reset();
    setCreating(true);
  };
  /** Leaves a deleted table for the list, and drops what was cached of it without reading it again. */
  const leaveDeleted = async (deletedId: string) => {
    const list = tablesQueryOptions(organizationId).queryKey;
    client.setQueryData(list, (tables) => tables?.filter((table) => table.entityId !== deletedId));
    await navigate(tableLink(organizationId));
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
          key={`${organizationId}:${data.table.entityId}`}
          organizationId={organizationId}
          detail={data}
          viewId={viewId}
          onViewChange={(viewId) =>
            void navigate({
              to: "/tables",
              search: (previous) => ({ ...previous, viewId }),
              resetScroll: false,
            })
          }
          onOpenRow={(row) => {
            void navigate(
              recordLink(organizationId, {
                entityType: "table_row",
                entityId: row.entityId,
                location: row.tableEntityId,
              }),
            );
          }}
          onDeleted={() => void leaveDeleted(data.table.entityId)}
        />
      )}
    </ResourceBoundary>
  );
  return (
    <PageLayout id="tables" aria-label="Tables application">
      <PageContent variant="page" scroll={listing ? "page" : "content"}>
        {listing ? (
          <>
            <PageHeader
              title="Tables"
              actions={
                !!listState.data?.length && (
                  <Button size="sm" onClick={openCreate}>
                    <Plus aria-hidden="true" />
                    New table
                  </Button>
                )
              }
            />
            <PageSection>
              <CollectionToolbar
                search={{
                  label: "Search tables",
                  value: query,
                  onChange: (value) => updateList({ search: value || undefined }),
                }}
                filters={
                  <FilterBar
                    fields={tableListFilterFields}
                    value={rowsFilterFromSearch(rows)}
                    onValueChange={(value) => updateList({ rows: rowsSearchFromFilter(value) })}
                  />
                }
              />
              <ResourceBoundary
                state={listState}
                name="tables"
                loading={
                  <TableList tables={[]} loading onCreate={openCreate} query={query} rows={rows} />
                }
                onRetry={() => void tables.refetch()}
              >
                {(data) => (
                  <TableList
                    tables={data}
                    loading={false}
                    onCreate={openCreate}
                    query={query}
                    rows={rows}
                  />
                )}
              </ResourceBoundary>
            </PageSection>
          </>
        ) : (
          <>
            <div>
              <BackLink>
                <Link {...tableLink(organizationId)}>All tables</Link>
              </BackLink>
            </div>
            <PageSection>
              {rowId ? (
                <ResourceBoundary state={rowState} name="row" onRetry={() => void row.refetch()}>
                  {() => table}
                </ResourceBoundary>
              ) : (
                table
              )}
            </PageSection>
          </>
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
        {creating && (
          <NameDialog
            title="New table"
            description="A row name or title column is never required."
            saveLabel="Create table"
            field={{ id: "table-name", label: "Table name", maxLength: 200, autoFocus: true }}
            schema={tableFormSchema}
            requireName
            pending={create.isPending}
            error={create.error}
            onClose={() => setCreating(false)}
            onSave={(name) => create.mutate(name)}
          />
        )}
      </PageContent>
    </PageLayout>
  );
}
