import type { PermissionLevel } from "@substrate/contracts/access/levels";
import type { CellValue, TablesWrite, UpdateTable } from "@substrate/contracts/tables/input";

import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { invalidateRowWrite, type RowsWritten } from "./invalidation";
import { mutateTables } from "@/api/tables/requests";
import { queryKeys } from "@/queries/keys";
import { invalidateTableViews } from "@/queries/targets";

export const tableWriteKey = (organizationId: string, tableId: string) =>
  [...queryKeys.tables(organizationId), tableId, "write"] as const;

export function tableMutationOptions(client: QueryClient, organizationId: string, tableId: string) {
  return mutationOptions({
    mutationKey: tableWriteKey(organizationId, tableId),
    mutationFn: (data: TablesWrite) => mutateTables({ data }),
    onSettled: async (data, error, input) => {
      if (!error && input.action === "deleteTable") return;
      const rowIds =
        input.action === "mutateRows"
          ? input.mutations.flatMap((mutation) =>
              mutation.action === "create" ? [] : [mutation.rowId],
            )
          : [];
      if (!error && input.action === "mutateRows")
        return invalidateRowWrite(client, organizationId, tableId, {
          rowIds,
          countChanged: input.mutations.some(
            (mutation) => mutation.action === "create" || mutation.action === "delete",
          ),
          // SAFETY: a `mutateRows` write resolves to the rows it wrote.
          written: (data as RowsWritten | undefined)?.rows,
        });
      await invalidateTableViews(client, organizationId, tableId, rowIds);
    },
  });
}

export function useTableWrites(organizationId: string, tableId: string, onSuccess: () => void) {
  const mutation = useMutation({
    ...tableMutationOptions(useQueryClient(), organizationId, tableId),
    onSuccess,
  });
  const request = () => ({ organizationId, tableId, requestId: crypto.randomUUID() });
  const rowWrite = (
    expectedSchemaVersion: number,
    mutations: Extract<TablesWrite, { action: "mutateRows" }>["mutations"],
  ): Extract<TablesWrite, { action: "mutateRows" }> => ({
    action: "mutateRows",
    ...request(),
    expectedSchemaVersion,
    mutations,
  });
  const updateSchema = (
    expectedSchemaVersion: number,
    change: Pick<
      UpdateTable,
      | "columns"
      | "primaryColumnId"
      | "views"
      | "name"
      | "description"
      | "aliases"
      | "terms"
      | "rules"
      | "actions"
    >,
  ) =>
    mutation.mutateAsync({
      action: "updateTable",
      ...request(),
      expectedSchemaVersion,
      ...change,
    });
  const saveCell = async ({
    expectedSchemaVersion,
    columnId,
    value,
    ...row
  }: {
    expectedSchemaVersion: number;
    columnId: string;
    value: CellValue | undefined;
    rowId: string;
    expectedVersion: number;
  }) => {
    await mutation.mutateAsync(
      rowWrite(expectedSchemaVersion, [
        {
          action: "update",
          ...row,
          ...(value === undefined ? { clear: [columnId] } : { set: { [columnId]: value } }),
        },
      ]),
    );
  };
  return {
    mutation,
    updateSchema,
    saveCell,
    saveReferenceNote: (
      expectedSchemaVersion: number,
      rowId: string,
      expectedVersion: number,
      fieldId: string,
      entityId: string,
      note: string,
    ) =>
      mutation.mutateAsync(
        rowWrite(expectedSchemaVersion, [
          {
            action: "update",
            rowId,
            expectedVersion,
            referenceNotes: [{ fieldId, entityId, note }],
          },
        ]),
      ),
    addRow: (expectedSchemaVersion: number) =>
      mutation.mutate(rowWrite(expectedSchemaVersion, [{ action: "create", values: {} }])),
    deleteRow: (expectedSchemaVersion: number, rowId: string, expectedVersion: number) =>
      mutation.mutateAsync(
        rowWrite(expectedSchemaVersion, [{ action: "delete", rowId, expectedVersion }]),
      ),
    applyAction: async (
      expectedSchemaVersion: number,
      rowId: string,
      expectedVersion: number,
      actionId: string,
    ) => {
      await mutation.mutateAsync(
        rowWrite(expectedSchemaVersion, [{ action: "apply", rowId, expectedVersion, actionId }]),
      );
    },
    shareTable: (actorEntityId: string, level: PermissionLevel | null) =>
      mutation.mutateAsync({ action: "shareTable", ...request(), actorEntityId, level }),
    deleteTable: () => mutation.mutateAsync({ action: "deleteTable", organizationId, tableId }),
  };
}
