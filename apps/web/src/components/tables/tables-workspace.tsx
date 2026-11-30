import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { RowDetails } from "./row-details";
import { TableList } from "./table-list";
import { TablePane } from "./table-pane";
import { mutateTables } from "@/api/tables/requests";
import { FormDialog } from "@/components/feedback/form-dialog";
import { ResourceBoundary } from "@/components/feedback/resource-boundary";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout, PageSection } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

export function TablesWorkspace({ tableId, rowId }: { tableId?: string; rowId?: string }) {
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
  const [name, setName] = useState("");
  const [requestId, setRequestId] = useState(crypto.randomUUID());
  const create = useMutation({
    mutationFn: () =>
      mutateTables({
        data: { action: "createTable", organizationId, requestId, name, columns: [] },
      }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: queryKeys.tables(organizationId) });
      if ("entityId" in result) {
        setCreating(false);
        setName("");
        await navigate(tableLink(organizationId, result.entityId));
      }
    },
  });
  const openCreate = () => {
    setRequestId(crypto.randomUUID());
    setName("");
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
          <RowDetails
            organizationId={organizationId}
            rowId={rowId}
            detail={detailState.data}
            onClose={() => {
              void navigate(tableLink(organizationId, selectedId));
            }}
          />
        )}
        {creating && (
          <FormDialog
            title="New table"
            description="Create a blank table. A row name or title column is never required."
            saveLabel="Create table"
            pending={create.isPending}
            error={create.error}
            disabled={!name.trim()}
            onClose={() => setCreating(false)}
            onSubmit={() => create.mutate()}
          >
            <div className="grid gap-2">
              <Label htmlFor="table-name">Table name</Label>
              <Input
                id="table-name"
                autoFocus
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </FormDialog>
        )}
      </PageContent>
    </PageLayout>
  );
}
