import type { TableColumn, TableFilter, TableView } from "@substrate/contracts/tables/input";

import { fromTableFilters, toTableFilters } from "./filters";
import type { FilterValue } from "@/components/filters";

export type ViewQuery = {
  filters: FilterValue;
  /** Saved filters the filter bar cannot show. */
  additional: TableFilter[];
  sort: TableView["sort"];
  visible: string[];
};

/** The rows a saved view shows, or every row and column without one. */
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

/**
 * Whether the shown filters, sort or columns differ from the selected view, or from every row and
 * column without one. Only then can the view be saved or reloaded.
 */
export function viewChanged(
  columns: TableColumn[],
  query: ViewQuery,
  view: TableView | undefined,
): boolean {
  const key = (query: ViewQuery) =>
    JSON.stringify([
      [...toTableFilters(columns, query.filters), ...query.additional],
      query.sort,
      query.visible,
    ]);
  return key(query) !== key(viewQuery(columns, view));
}
