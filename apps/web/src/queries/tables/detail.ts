import { useQuery } from "@tanstack/react-query";

import { useMemo } from "react";

import { tablePeopleQueryOptions, tableQueryOptions } from "./options";

const nobody: never[] = [];

/**
 * A table with the people who can be assigned in it. The people are read only for a table with an
 * actor column; a table without one has none to show.
 */
export function useTableDetail(organizationId: string, tableId: string | undefined) {
  const detail = useQuery(tableQueryOptions(organizationId, tableId));
  const assigns = detail.data?.table.columns.some((column) => column.type === "actor") ?? false;
  const people = useQuery({
    ...tablePeopleQueryOptions(organizationId, tableId),
    enabled: assigns,
  });
  const table = detail.data?.table;
  const actors = assigns ? people.data : nobody;
  const data = useMemo(() => (table && actors ? { table, actors } : undefined), [table, actors]);
  const error = detail.error ?? (assigns ? people.error : null);
  return {
    data,
    error,
    isPending: data === undefined && !error,
    refetch: () => {
      void detail.refetch();
      if (assigns) void people.refetch();
    },
  };
}
