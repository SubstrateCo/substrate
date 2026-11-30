import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { RowDetails } from "./row-details";
import { TableList } from "./table-list";
import { TablePane } from "./table-pane";
import { mutateTables } from "@/api/tables/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/error-state";
import { FormDialog } from "@/components/feedback/form-dialog";
import { LoadingState } from "@/components/feedback/loading-state";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, tableLink } from "@/lib/navigation/record-links";
import { queryKeys } from "@/queries/keys";
import {
  tableQueryOptions,
  tableRowQueryOptions,
  tablesQueryOptions,
} from "@/queries/tables/options";
import { cn } from "cn";
import { Plus } from "lucide-react";

export function TablesWorkspace({ tableId, rowId }: { tableId?: string; rowId?: string }) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const listing = !tableId && !rowId;
  const tables = useQuery({ ...tablesQueryOptions(organizationId), enabled: listing });
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  const selectedId = row.data?.tableEntityId ?? tableId;
  const detail = useQuery(tableQueryOptions(organizationId, selectedId));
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
  return (
    <PageLayout id="tables" aria-label="Tables application">
      <PageContent>
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-6 p-6",
            // An open table fits its page size to the pane, so only the grid scrolls.
            listing ? "overflow-y-auto" : "overflow-hidden",
          )}
        >
          {listing ? (
            <>
              <PageHeader
                title="Tables"
                actions={
                  !!tables.data?.length && (
                    <Button size="sm" onClick={openCreate}>
                      <Plus aria-hidden="true" />
                      New table
                    </Button>
                  )
                }
              />
              <TableList
                organizationId={organizationId}
                tables={tables.data ?? []}
                loading={tables.isPending}
                error={tables.error}
                onRetry={() => void tables.refetch()}
                onCreate={openCreate}
              />
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div>
                <BackLink>
                  <Link {...tableLink(organizationId)}>All tables</Link>
                </BackLink>
              </div>
              {row.error && (
                <ErrorState
                  title="Could not open row"
                  description={actionErrorMessage(row.error, "This row is unavailable.")}
                />
              )}
              {((rowId && row.isPending) || (selectedId && detail.isPending)) && (
                <LoadingState label="Loading table" />
              )}
              {detail.error && (
                <ErrorState
                  title="Could not open table"
                  description={actionErrorMessage(detail.error, "This table is unavailable.")}
                  onRetry={() => void detail.refetch()}
                />
              )}
              {detail.data && (
                <TablePane
                  key={`${organizationId}:${detail.data.table.entityId}`}
                  organizationId={organizationId}
                  detail={detail.data}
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
            </div>
          )}
        </div>
        {rowId && detail.data && (
          <RowDetails
            organizationId={organizationId}
            rowId={rowId}
            detail={detail.data}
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
