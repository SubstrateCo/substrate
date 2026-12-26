import type { QueryRows } from "@substrate/contracts/tables/input";

import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { invalidateTargets, searchTargets, tableDataTargets, tableLookupTargets } from "../targets";
import { tableRowCache, tableRowQueryOptions, tableRowsCache } from "./options";

type PageRow = NonNullable<ReturnType<typeof tableRowsCache.read>>["rows"][number];

export interface RowsWritten {
  rows: PageRow[];
}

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
    written?: PageRow[];
    live?: boolean;
  },
) {
  const labels = queryKeys.recordLabels(organizationId);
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
  const hasLookups = client
    .getQueryCache()
    .findAll({
      queryKey: queryKeys.tables(organizationId),
    })
    .some((query) => {
      const row = tableRowCache.read(query);
      const page = tableRowsCache.read(query);
      return (
        (row?.tableEntityId === tableId && !!row.lookupDependencies?.length) ||
        (page?.lookupDependencies?.length &&
          query.queryKey.at(-1) &&
          // SAFETY: a rows page key ends with QueryRows.
          (query.queryKey.at(-1) as QueryRows).tableId === tableId)
      );
    });
  if (live && !countChanged && written) {
    if (!hasLookups) {
      showWrittenRows(client, organizationId, written);
      return invalidateTargets(client, names);
    }
  }
  return invalidateTargets(client, [
    ...tableDataTargets(organizationId, tableId),
    ...tableLookupTargets(organizationId, { tableId, recordIds: rowIds }),
    { queryKey: queryKeys.activity(organizationId, tableId) },
    ...(countChanged ? [{ queryKey: [...queryKeys.tables(organizationId), "list"] }] : []),
    ...rowIds.map((id) => ({ queryKey: queryKeys.activity(organizationId, id) })),
    ...names,
    { queryKey: queryKeys.messagePages(organizationId), linksTo: rowIds },
    ...searchTargets(organizationId),
  ]);
}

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
