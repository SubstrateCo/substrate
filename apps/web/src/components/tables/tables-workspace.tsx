import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { CreateTableDialog } from "./create-table-dialog";
import { RowDetailsContent } from "./row-details";
import { TableList } from "./table-list";
import { TablePane } from "./table-pane";
import { mutateTables } from "@/api/tables/requests";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout, PageSection } from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, tableLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { queryKeys } from "@/queries/keys";
import {
  tableQueryOptions,
  tableRowQueryOptions,
  tablesQueryOptions,
} from "@/queries/tables/options";
import { Plus } from "lucide-react";

export function TablesWorkspace({
  tableId,
  rowId,
  viewId,
}: {
  tableId?: string;
  rowId?: string;
  viewId?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const listing = !tableId && !rowId;
  const tables = useQuery({ ...tablesQueryOptions(organizationId), enabled: listing });
  const listState = resourceState(tables);
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  const rowState = resourceState(row);
  const selectedId = rowState.data?.tableEntityId ?? tableId;
  const detail = useQuery(tableQueryOptions(organizationId, selectedId));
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
      await client.invalidateQueries({ queryKey: queryKeys.tables(organizationId) });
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
  const table = (
    <ResourceBoundary state={detailState} name="table" onRetry={() => void detail.refetch()}>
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
              <ResourceBoundary
                state={listState}
                name="tables"
                loading={
                  <TableList
                    organizationId={organizationId}
                    tables={[]}
                    loading
                    onCreate={openCreate}
                  />
                }
                onRetry={() => void tables.refetch()}
              >
                {(data) => (
                  <TableList
                    organizationId={organizationId}
                    tables={data}
                    loading={false}
                    onCreate={openCreate}
                  />
                )}
              </ResourceBoundary>
            </PageSection>
          </>
        ) : (
          <PageSection>
            <div>
              <BackLink>
                <Link {...tableLink(organizationId)}>All tables</Link>
              </BackLink>
            </div>
            {rowId ? (
              <ResourceBoundary state={rowState} name="row" onRetry={() => void row.refetch()}>
                {() => table}
              </ResourceBoundary>
            ) : (
              table
            )}
          </PageSection>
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
          <CreateTableDialog
            pending={create.isPending}
            error={create.error}
            onClose={() => setCreating(false)}
            onCreate={(name) => create.mutate(name)}
          />
        )}
      </PageContent>
    </PageLayout>
  );
}
