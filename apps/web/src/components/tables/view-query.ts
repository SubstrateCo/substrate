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
  const active = new Set<string>();
  for (const column of columns) {
    if (!column.retired) active.add(column.id);
  }
  const selected = view?.visibleColumnIds;
  return {
    filters: parsed.value,
    additional: parsed.additional,
    sort: view?.sort ?? null,
    visible: selected?.length ? selected.filter((id) => active.has(id)) : [...active],
  };
}

export function columnLayout(columns: TableColumn[], visible: string[]) {
  const active = columns.filter((column) => !column.retired);
  const byId = new Map(active.map((column) => [column.id, column]));
  const positions = new Map(visible.map((id, index) => [id, index]));
  const selected = visible.flatMap((id) => byId.get(id) ?? []);
  const ordered = [...selected, ...active.filter((column) => !positions.has(column.id))];
  return { selected, ordered, positions, visible };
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
