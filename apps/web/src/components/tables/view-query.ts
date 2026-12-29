import type { TableColumn, TableFilter, TableView } from "@substrate/contracts/tables/input";
import { deepEqual } from "@tanstack/react-router";

import { fromTableFilters, toTableFilters } from "./filters";
import type { FilterValue } from "@/components/filters";

export type ViewQuery = {
  filters: FilterValue;
  /** Saved filters the filter bar cannot show. */
  additional: TableFilter[];
  sort: TableView["sort"];
  visible: string[];
};

export function viewQuery(columns: TableColumn[], view: TableView | undefined): ViewQuery {
  const parsed = fromTableFilters(columns, view?.filters ?? []);
  return {
    filters: parsed.value,
    additional: parsed.additional,
    sort: view?.sort ?? null,
    visible: (view?.visibleColumnIds.length
      ? view.visibleColumnIds
      : columns.map((column) => column.id)
    ).filter((id) => columns.some((column) => column.id === id && !column.retired)),
  };
}

export function viewChanged(
  columns: TableColumn[],
  query: ViewQuery,
  view: TableView | undefined,
): boolean {
  const normalize = ({ filters, additional, sort, visible }: ViewQuery) => ({
    filters: [...toTableFilters(columns, filters), ...additional],
    sort,
    visible,
  });
  return !deepEqual(normalize(query), normalize(viewQuery(columns, view)));
}
