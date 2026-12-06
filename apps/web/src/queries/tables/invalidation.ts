import type { QueryRows } from "@substrate/contracts/tables/input";

import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { invalidateTargets, searchTargets, tableDataTargets } from "../targets";
import { tableRowQueryOptions, tableRowsCache } from "./options";

type PageRow = NonNullable<ReturnType<typeof tableRowsCache.read>>["rows"][number];

/**
 * What a `mutateRows` write resolves to: the server reads the written rows with the same
 * projection as a rows page, with every column.
 */
export interface RowsWritten {
  rows: PageRow[];
}

/**
 * Refreshes what a row write changed, for the writer: the table's rows and open rows, the table's
 * history, the written rows' own history and names, and the row count only when rows came or went.
 * The table's detail and the people who can be assigned did not change.
 *
 * While realtime is live for the workspace, a write that only changed cells hints the table's
 * rows and each row's detail and history to every reader, the writer too, so the writer shows the
 * rows the write returned and refreshes only the rows' names, which those hints leave alone.
 */
export function invalidateRowWrite(
  client: QueryClient,
  organizationId: string,
  tableId: string,
  {
    rowIds,
    countChanged,
    written,
    live = realtimeHealth.isLive(organizationId),
  }: {
    rowIds: string[];
    countChanged: boolean;
    /** The rows as the write returned them. */
    written?: PageRow[];
    live?: boolean;
  },
) {
  const labels = queryKeys.recordLabels(organizationId);
  // A row's name is its primary cell, which the write may have changed.
  const names = client
    .getQueryCache()
    .findAll({
      queryKey: labels,
      predicate: (query) => {
        const requested = query.queryKey[labels.length];
        return Array.isArray(requested) && requested.some((id) => rowIds.includes(id));
      },
    })
    .map(({ queryKey }) => ({ queryKey, exact: true }));
  if (live && !countChanged && written) {
    showWrittenRows(client, organizationId, written);
    return invalidateTargets(client, names);
  }
  return invalidateTargets(client, [
    ...tableDataTargets(organizationId, tableId),
    { queryKey: queryKeys.activity(organizationId, tableId) },
    ...(countChanged
      ? [
          { queryKey: [...queryKeys.tables(organizationId), "list"] },
          { queryKey: [...queryKeys.tables(organizationId), "table", tableId], exact: true },
        ]
      : []),
    ...rowIds.map((id) => ({ queryKey: queryKeys.activity(organizationId, id) })),
    ...names,
    { queryKey: queryKeys.messagePages(organizationId), linksTo: rowIds },
    ...searchTargets(organizationId),
  ]);
}

/**
 * Writes rows a write returned into the cached pages and open rows that show them, until the
 * write's hint reads them. A page keeps only the cells of the columns it asked for.
 */
function showWrittenRows(client: QueryClient, organizationId: string, written: PageRow[]) {
  const rows = new Map(written.map((row) => [row.entityId, row] as const));
  for (const query of client
    .getQueryCache()
    .findAll({ queryKey: [...queryKeys.tables(organizationId), "rows"] })) {
    const page = tableRowsCache.read(query);
    if (!page?.rows.some((row) => rows.has(row.entityId))) continue;
    // SAFETY: rows page keys end with their query input.
    const { columnIds } = query.queryKey.at(-1) as Pick<QueryRows, "columnIds">;
    const cells = (row: PageRow): PageRow =>
      columnIds
        ? {
            ...row,
            values: Object.fromEntries(
              Object.entries(row.values).filter(([id]) => columnIds.includes(id)),
            ),
          }
        : row;
    client.setQueryData(query.queryKey, {
      ...page,
      rows: page.rows.map((row) => {
        const next = rows.get(row.entityId);
        return next ? cells(next) : row;
      }),
    });
  }
  for (const row of written)
    client.setQueryData(
      tableRowQueryOptions(organizationId, row.entityId).queryKey,
      (current) => current && row,
    );
}
