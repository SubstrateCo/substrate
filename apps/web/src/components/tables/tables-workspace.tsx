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
import { NameDialog } from "./name-dialog";
import { RowDetailsContent } from "./row-details";
import { TablePane } from "./table-pane";
import { mutateTables, type listTables } from "@/api/tables/requests";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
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

const column = createAppColumnHelper<Awaited<ReturnType<typeof listTables>>[number]>();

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
  const updateList = (next: { search?: string; rows?: string }) => {
    void navigate({
      to: "/tables",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  };
  const tables = useQuery(tablesQueryOptions(organizationId));
  const state = resourceState(tables);
  const columns = useMemo(() => listColumns(organizationId), [organizationId]);
  const rowsFilter = rowsFilterFromSearch(rows);
  const name = query.trim().toLocaleLowerCase();
  const filtering = name !== "" || !!rowsFilter.rows;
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
    <>
      <PageHeader
        mobileSearch
        title="Tables"
        actions={
          !!state.data?.length && (
            <Button size="sm" onClick={onCreate}>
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
    </>
  );
}

type Selection = {
  tableId?: string;
  rowId?: string;
  viewId?: string;
};

export function TablesWorkspace({
  query,
  rows,
  ...selection
}: Selection & {
  query: string;
  rows?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const listing = !selection.tableId && !selection.rowId;
  const askAgent = useAgentAction();
  /** One create request per opened dialog, so a retry cannot create a second table. */
  const [requestId, setRequestId] = useState<string>();
  const create = useMutation({
    mutationFn: (input: { name: string; requestId: string }) =>
      mutateTables({
        data: { action: "createTable", organizationId, ...input, columns: [] },
      }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: tablesQueryOptions(organizationId).queryKey });
      if ("entityId" in result) {
        setRequestId(undefined);
        await navigate(tableLink(organizationId, result.entityId));
      }
    },
  });
  const openCreate = () => {
    askAgent(
      { body: "Create a table for me. What I want to track, its name and columns: " },
      () => {
        create.reset();
        setRequestId(crypto.randomUUID());
      },
    );
  };
  return (
    <PageLayout id="tables" aria-label="Tables application">
      <PageContent variant="page" scroll={listing ? "page" : "content"}>
        {listing ? (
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
      </PageContent>
    </PageLayout>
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
