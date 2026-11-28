import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { RowDetails } from "./row-details";
import { TablePane } from "./table-pane";
import { mutateTables } from "@/api/tables/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { FormDialog } from "@/components/feedback/form-dialog";
import { LoadingState } from "@/components/feedback/loading-state";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { tableLink } from "@/lib/navigation/record-links";
import { queryKeys } from "@/queries/keys";
import {
  tableQueryOptions,
  tableRowQueryOptions,
  tablesQueryOptions,
} from "@/queries/tables/options";
import { Plus, Table2 } from "lucide-react";

export function TablesWorkspace({ tableId, rowId }: { tableId?: string; rowId?: string }) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const client = useQueryClient();
  const tables = useQuery(tablesQueryOptions(organizationId));
  const row = useQuery(tableRowQueryOptions(organizationId, rowId));
  const selectedId =
    row.data?.tableEntityId ?? tableId ?? (!rowId ? tables.data?.[0]?.entityId : undefined);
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
        {mobile && !!tables.data?.length && (
          <div className="md:hidden">
            <MobileSectionNav
              label="Tables"
              current={
                tables.data.find((table) => table.entityId === selectedId)?.name ?? "Choose table"
              }
              items={tables.data.map((table) => ({
                key: table.entityId,
                label: table.name,
                link: tableLink(organizationId, table.entityId),
                current: table.entityId === selectedId,
              }))}
              actions={
                <Button
                  variant="ghost"
                  size="selection"
                  className="min-w-11"
                  aria-label="New table"
                  onClick={openCreate}
                >
                  <Plus aria-hidden="true" />
                </Button>
              }
            />
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
          {(!mobile || !tables.data?.length) && (
            <PageHeader
              title="Tables"
              actions={
                <Button
                  variant={tables.data?.length ? "outline" : "default"}
                  size="sm"
                  onClick={openCreate}
                >
                  <Plus aria-hidden="true" />
                  New table
                </Button>
              }
            >
              {!!tables.data?.length && (
                <NativeSelect
                  aria-label="Table"
                  value={selectedId ?? ""}
                  onChange={(event) => void navigate(tableLink(organizationId, event.target.value))}
                >
                  {tables.data.map((table) => (
                    <NativeSelectOption key={table.entityId} value={table.entityId}>
                      {table.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </PageHeader>
          )}
          {tables.error && (
            <ErrorState
              title="Could not load tables"
              description={actionErrorMessage(tables.error, "Tables are unavailable.")}
              onRetry={() => void tables.refetch()}
            />
          )}
          {row.error && (
            <ErrorState
              title="Could not open row"
              description={actionErrorMessage(row.error, "This row is unavailable.")}
            />
          )}
          {(tables.isPending || (rowId && row.isPending)) && (
            <LoadingState label="Loading tables" />
          )}
          {tables.data?.length === 0 && !tableId && !rowId && (
            <ContentNotice
              icon={Table2}
              title="No tables yet"
              description="Create a table, add optional columns, and start with any blank row."
            />
          )}
          {selectedId && detail.isPending && <LoadingState label="Loading table" />}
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
                void navigate(tableLink(organizationId, row.tableEntityId, row.entityId));
              }}
            />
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
