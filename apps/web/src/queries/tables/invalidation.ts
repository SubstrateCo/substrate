import type { QueryRows } from "@substrate/contracts/tables/input";

import type { Query, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { invalidateTargets, searchTargets, tableDataTargets, tableLookupTargets } from "../targets";
import { tableRowCache, tableRowQueryOptions, tableRowsCache } from "./options";
import { projectRow } from "./projection";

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
  let changed: Set<string> | undefined;
  const names = client
    .getQueryCache()
    .findAll({
      queryKey: labels,
      predicate: (query) => {
        const requested = query.queryKey[labels.length];
        if (!Array.isArray(requested)) return false;
        if (rowIds.length === 1) return requested.some((id) => id === rowIds[0]);
        const ids = (changed ??= new Set(rowIds));
        return requested.some((id) => ids.has(id));
      },
    })
    .map(({ queryKey }) => ({ queryKey, exact: true }));
  if (live && !countChanged && written) {
    const tables = client.getQueryCache().findAll({ queryKey: queryKeys.tables(organizationId) });
    const hasLookups = tables.some((query) => {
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
    if (!hasLookups) {
      showWrittenRows(client, organizationId, written, tables);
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

function showWrittenRows(
  client: QueryClient,
  organizationId: string,
  written: PageRow[],
  tables: Query[],
) {
  const rows = new Map(written.map((row) => [row.entityId, row] as const));
  for (const query of tables) {
    const page = tableRowsCache.read(query);
    if (!page?.rows.some((row) => (rows.get(row.entityId)?.version ?? row.version) > row.version))
      continue;
    // SAFETY: rows page keys end with their query input.
    const { columnIds } = query.queryKey.at(-1) as Pick<QueryRows, "columnIds">;
    const visible = columnIds && new Set(columnIds);
    client.setQueryData(query.queryKey, {
      ...page,
      rows: page.rows.map((row) => {
        const next = rows.get(row.entityId);
        return next && next.version > row.version ? projectRow(next, visible) : row;
      }),
    });
  }
  for (const row of written)
    client.setQueryData(tableRowQueryOptions(organizationId, row.entityId).queryKey, (current) =>
      current && row.version > current.version ? row : undefined,
    );
}
