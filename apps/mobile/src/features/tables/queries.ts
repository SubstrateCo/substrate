import type { QueryRows, TablesWrite } from "@substrate/contracts/tables/input";

import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { tableRequests } from "./requests";
import { queryKeys, type QueryScope } from "@/queries/keys";

/** Rows a page reads. The web fits a page to its grid; a phone list reads ahead instead. */
const pageSize = 50;

export type RowsQuery = Omit<QueryRows, "cursor" | "limit">;

export const tableKeys = {
  all: (scope: QueryScope) => queryKeys.domain(scope, "tables"),
  list: (scope: QueryScope) => [...tableKeys.all(scope), "list"] as const,
  table: (scope: QueryScope, tableId: string) =>
    [...tableKeys.all(scope), "table", tableId] as const,
  people: (scope: QueryScope, tableId: string) =>
    [...tableKeys.all(scope), "people", tableId] as const,
  row: (scope: QueryScope, rowId: string) => [...tableKeys.all(scope), "row", rowId] as const,
  /** Every rows list of one table, whatever its filters, sort and columns. */
  rowsOf: (scope: QueryScope, tableId: string) =>
    [...tableKeys.all(scope), "rows", tableId] as const,
};

export const tableQueries = {
  list: (scope: QueryScope) =>
    queryOptions({
      queryKey: tableKeys.list(scope),
      queryFn: ({ signal }) =>
        tableRequests.list({ organizationId: scope.organizationId }, { signal }),
    }),
  table: (scope: QueryScope, tableId: string) =>
    queryOptions({
      queryKey: tableKeys.table(scope, tableId),
      queryFn: ({ signal }) =>
        tableRequests.table({ organizationId: scope.organizationId, tableId }, { signal }),
    }),
  people: (scope: QueryScope, tableId: string | undefined) =>
    queryOptions({
      queryKey: tableKeys.people(scope, tableId ?? ""),
      queryFn: tableId
        ? ({ signal }) =>
            tableRequests.people(
              { organizationId: scope.organizationId, tableEntityId: tableId },
              { signal },
            )
        : skipToken,
    }),
  row: (scope: QueryScope, rowId: string) =>
    queryOptions({
      queryKey: tableKeys.row(scope, rowId),
      queryFn: ({ signal }) =>
        tableRequests.row({ organizationId: scope.organizationId, rowId }, { signal }),
    }),
  rows: (scope: QueryScope, input: RowsQuery) =>
    infiniteQueryOptions({
      queryKey: [...tableKeys.rowsOf(scope, input.tableId), input],
      initialPageParam: undefined as string | undefined,
      queryFn: ({ signal, pageParam }) =>
        tableRequests.rows(
          { organizationId: scope.organizationId, ...input, cursor: pageParam, limit: pageSize },
          { signal },
        ),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
    }),
};

/** The rows a write changed in place. A new row has nothing cached; a deleted one is gone. */
function writtenRows(write: Extract<TablesWrite, { action: "mutateRows" }>) {
  return write.mutations.flatMap((mutation) =>
    mutation.action === "update" ? [mutation.rowId] : [],
  );
}

/**
 * Refreshes what a table write changed. A cell edit changes only the table's rows and the rows it
 * wrote; rows that come or go change the count too; a schema, view or access change reads the
 * table again. Other tables stay as they are.
 */
export function invalidateTableWrite(client: QueryClient, scope: QueryScope, write: TablesWrite) {
  if (write.action === "createTable")
    return client.invalidateQueries({ queryKey: tableKeys.list(scope) });
  if (write.action === "deleteTable") return Promise.resolve();
  const rows = client.invalidateQueries({ queryKey: tableKeys.rowsOf(scope, write.tableId) });
  if (write.action === "mutateRows") {
    const counted = write.mutations.some((mutation) => mutation.action !== "update");
    return Promise.all([
      rows,
      ...writtenRows(write).map((rowId) =>
        client.invalidateQueries({ queryKey: tableKeys.row(scope, rowId), exact: true }),
      ),
      ...(counted
        ? [
            client.invalidateQueries({ queryKey: tableKeys.list(scope) }),
            client.invalidateQueries({ queryKey: tableKeys.table(scope, write.tableId) }),
          ]
        : []),
    ]);
  }
  return Promise.all([
    rows,
    client.invalidateQueries({ queryKey: tableKeys.table(scope, write.tableId) }),
    client.invalidateQueries({ queryKey: tableKeys.list(scope) }),
    // A new title column renames every open row.
    client.invalidateQueries({ queryKey: [...tableKeys.all(scope), "row"] }),
  ]);
}

/** Drops what was cached of a deleted table without reading it again. */
export function forgetTable(client: QueryClient, scope: QueryScope, tableId: string) {
  client.setQueryData(tableQueries.list(scope).queryKey, (tables) =>
    tables?.filter((table) => table.entityId !== tableId),
  );
  client.removeQueries({ queryKey: tableKeys.table(scope, tableId), exact: true });
  client.removeQueries({ queryKey: tableKeys.people(scope, tableId), exact: true });
  client.removeQueries({ queryKey: tableKeys.rowsOf(scope, tableId) });
  return client.invalidateQueries({ queryKey: tableKeys.list(scope) });
}

export function useTablesWrite(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (write: TablesWrite) => tableRequests.mutate(write),
    // A failure may mean a stale version: read again so the next try starts from the latest.
    onSettled: (_data, _error, write) => invalidateTableWrite(client, scope, write),
  });
}
