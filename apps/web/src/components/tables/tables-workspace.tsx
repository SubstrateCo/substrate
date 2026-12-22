import { tableFormSchema } from "@substrate/contracts/tables/forms";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useMemo, useState } from "react";

import {
  matchesRowsFilter,
  rowsFilterFromSearch,
  rowsSearchFromFilter,
  tableListFilterFields,
} from "./list-filters";
import { RowDetailsContent } from "./row-details";
import { TablePane } from "./table-pane";
import { mutateTables, type listTables } from "@/api/tables/requests";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { AppTable, createAppColumnHelper, tableLink as linkClass } from "@/components/data-table";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar } from "@/components/filters";
import { PageSection, PageToolbar, PageView } from "@/components/layout/page-layout";
import { BackLink, PageHeader } from "@/components/layout/page-layout/page-header";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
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

type Selection = { tableId?: string; rowId?: string; viewId?: string };

const column = createAppColumnHelper<Awaited<ReturnType<typeof listTables>>[number]>();
const listColumns = (organizationId: string) =>
  column.columns([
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

export function TablesWorkspace({
  query,
  rows,
  ...selection
}: Selection & { query: string; rows?: string }) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const askAgent = useAgentAction();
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
  const openCreate = () =>
    askAgent(
      { body: "Create a table for me. What I want to track, its name and columns: " },
      () => {
        create.reset();
        setRequestId(crypto.randomUUID());
      },
    );
  return (
    <>
      {!selection.tableId && !selection.rowId ? (
        <TableList query={query} rows={rows} onCreate={openCreate} />
      ) : (
        <SelectedTable {...selection} />
      )}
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
    </>
  );
}

function TableList({
  query,
  rows,
  onCreate,
}: {
  query: string;
  rows?: string;
  onCreate: () => void;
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
  const tables = useQuery(tablesQueryOptions(organizationId));
  const state = resourceState(tables);
  const columns = useMemo(() => listColumns(organizationId), [organizationId]);
  const rowsFilter = rowsFilterFromSearch(rows);
  const name = query.trim().toLocaleLowerCase();
  const filtering = name !== "" || Boolean(rowsFilter.rows);
  const matches = (state.data ?? []).filter(
    (table) =>
      table.name.toLocaleLowerCase().includes(name) &&
      matchesRowsFilter(table.rowCount, rowsFilter),
  );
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
  return (
    <PageView
      header={
        <PageHeader
          mobileSearch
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
              onValueChange={(value) => updateList({ rows: rowsSearchFromFilter(value) })}
            />
          }
        />
        <ResourceBoundary
          state={state}
          name="tables"
          loading={list}
          onRetry={() => void tables.refetch()}
        >
          {() => list}
        </ResourceBoundary>
      </PageSection>
    </PageView>
  );
}

function SelectedTable({ tableId, rowId, viewId }: Selection) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  const rowState = resourceState(row);
  const selectedId = rowState.data?.tableEntityId ?? tableId;
  const detail = useTableDetail(organizationId, selectedId);
  const detailState = resourceState(detail);
  const leaveDeleted = async (deletedId: string) => {
    const list = tablesQueryOptions(organizationId).queryKey;
    client.setQueryData(list, (items) => items?.filter((table) => table.entityId !== deletedId));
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
          back={
            <BackLink>
              <Link {...tableLink(organizationId)}>All tables</Link>
            </BackLink>
          }
          key={`${organizationId}:${data.table.entityId}`}
          organizationId={organizationId}
          detail={data}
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
        <ResourceBoundary state={rowState} name="row" onRetry={() => void row.refetch()}>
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
