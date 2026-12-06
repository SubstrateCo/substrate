import {
  cellReferences,
  type QueryRows,
  type ReadCellValue,
} from "@substrate/contracts/tables/input";

import { queryOptions, skipToken } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import {
  getTable,
  getTablePeople,
  getTableRow,
  listTables,
  queryTableRows,
} from "@/api/tables/requests";

export const tablesQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.tables(organizationId), "list"],
    meta: { refreshError: "Couldn’t refresh tables" },
    queryFn: ({ signal }) => listTables({ data: { organizationId }, signal }),
    retry: false,
  });
export const tableQueryOptions = (organizationId: string, tableId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.tables(organizationId), "table", tableId],
    meta: { refreshError: "Couldn’t refresh table" },
    queryFn: tableId
      ? ({ signal }) => getTable({ data: { organizationId, tableId }, signal })
      : skipToken,
    retry: false,
  });
/**
 * The people who can be assigned in a table. Outside the table's detail key, so table hints do not
 * read them again; membership, profile and access hints do.
 */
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
    queryKey: [...queryKeys.tables(organizationId), "row", rowId],
    meta: { refreshError: "Couldn’t refresh row" },
    queryFn: rowId
      ? ({ signal }) => getTableRow({ data: { organizationId, rowId }, signal })
      : skipToken,
    retry: false,
  });

/** The records that rows' record cells name, whose titles the rows show. */
function referencedRecords(rows: readonly { values: Record<string, ReadCellValue> }[]) {
  return rows.flatMap((row) =>
    Object.values(row.values).flatMap((value) =>
      cellReferences(value).map((reference) => reference.entityId),
    ),
  );
}

export const tableRowCache = cachedQuery<typeof tableRowQueryOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.tables(""), "row"]),
  shows: (row) => ({ links: referencedRecords([row]) }),
});
export const tableRowsQueryOptions = (organizationId: string, input: QueryRows) =>
  queryOptions({
    queryKey: [...queryKeys.tables(organizationId), "rows", input],
    queryFn: ({ signal }) => queryTableRows({ data: { organizationId, ...input }, signal }),
    retry: false,
  });

export const tableRowsCache = cachedQuery<typeof tableRowsQueryOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.tables(""), "rows"]),
  shows: (page) => ({ links: referencedRecords(page.rows) }),
});
