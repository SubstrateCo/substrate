import {
  cellReferences,
  type QueryRows,
  type ReadCellValue,
} from "@substrate/contracts/tables/input";

import { queryOptions, skipToken } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { recordKeys } from "../records/keys";
import { lookupDependencies, lookupReferences, type WithLookupDependencies } from "./dependencies";
import {
  getTable,
  getTablePeople,
  getTableRow,
  listTables,
  queryTableRows,
} from "@/api/tables/requests";

export const tablesQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: recordKeys.table.list(organizationId),
    meta: { refreshError: "Couldn’t refresh tables" },
    queryFn: ({ signal }) => listTables({ data: { organizationId }, signal }),
    retry: false,
  });
export const tableQueryOptions = (organizationId: string, tableId?: string) =>
  queryOptions({
    queryKey: recordKeys.table.detail(organizationId, tableId),
    meta: { refreshError: "Couldn’t refresh table" },
    queryFn: tableId
      ? ({ signal }) => getTable({ data: { organizationId, tableId }, signal })
      : skipToken,
    retry: false,
  });
export const tablePeopleKey = (organizationId: string) =>
  [...queryKeys.tables(organizationId), "people"] as const;
export const tablePeopleQueryOptions = (organizationId: string, tableEntityId?: string) =>
  queryOptions({
    queryKey: [...tablePeopleKey(organizationId), tableEntityId],
    meta: { refreshError: "Couldn’t refresh people" },
    queryFn: tableEntityId
      ? ({ signal }) => getTablePeople({ data: { organizationId, tableEntityId }, signal })
      : skipToken,
    retry: false,
  });
export const tableRowQueryOptions = (organizationId: string, rowId?: string) =>
  queryOptions({
    queryKey: recordKeys.table_row.detail(organizationId, rowId),
    meta: { refreshError: "Couldn’t refresh row" },
    queryFn: rowId
      ? async ({ signal, client }) => {
          const row = await getTableRow({ data: { organizationId, rowId }, signal });
          const { table } = await client.query({
            ...tableQueryOptions(organizationId, row.tableEntityId),
            staleTime: Infinity,
          });
          const result: WithLookupDependencies<typeof row> = {
            ...row,
            lookupDependencies: lookupDependencies(table.columns, [row]),
          };
          return result;
        }
      : skipToken,
    retry: false,
  });

function referencedRecords(rows: readonly { values: Record<string, ReadCellValue> }[]) {
  return rows.flatMap((row) =>
    Object.values(row.values).flatMap((value) =>
      cellReferences(value).map((reference) => reference.entityId),
    ),
  );
}

export const tableRowCache = cachedQuery<typeof tableRowQueryOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.tables(""), "row"]),
  shows: (row) => ({
    links: [
      ...referencedRecords([row]),
      ...(row.lookupDependencies?.flatMap((d) => d.recordIds) ?? []),
    ],
    lookups: row.lookupDependencies,
  }),
});
export const tableRowsQueryOptions = (organizationId: string, input: QueryRows) =>
  queryOptions({
    queryKey: [...queryKeys.tables(organizationId), "rows", input],
    queryFn: async ({ signal, client }) => {
      const { table } = await client.query({
        ...tableQueryOptions(organizationId, input.tableId),
        staleTime: Infinity,
      });
      const references = lookupReferences(table.columns, input.columnIds);
      const columnIds = input.columnIds
        ? [...new Set([...input.columnIds, ...references.map((column) => column.id)])]
        : undefined;
      const page = await queryTableRows({
        data: { organizationId, ...input, columnIds },
        signal,
      });
      const result: WithLookupDependencies<typeof page> = {
        ...page,
        lookupDependencies: lookupDependencies(table.columns, page.rows, input.columnIds),
        rows: input.columnIds
          ? page.rows.map((row) => ({
              ...row,
              values: Object.fromEntries(
                Object.entries(row.values).filter(([id]) => input.columnIds!.includes(id)),
              ),
            }))
          : page.rows,
      };
      return result;
    },
    retry: false,
  });

export const tableRowsCache = cachedQuery<typeof tableRowsQueryOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.tables(""), "rows"]),
  shows: (page) => ({
    links: [
      ...referencedRecords(page.rows),
      ...(page.lookupDependencies?.flatMap((d) => d.recordIds) ?? []),
    ],
    lookups: page.lookupDependencies,
  }),
});
