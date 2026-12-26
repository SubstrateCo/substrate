import {
  validateCellValue,
  type RowValues,
  type TableColumn,
  type TableFilter,
  type UpdateTable,
} from "@substrate/contracts/tables/input";

import { fromTableFilters, tableFilterFields, toTableFilters } from "./filters";
import type { FilterField, FilterValue } from "@/components/filters/types";
import { Link2, Users } from "lucide-react";

export type NamedRule = NonNullable<UpdateTable["rules"]>[number];
export type NamedAction = NonNullable<UpdateTable["actions"]>[number];

const referenceColumn = (column: TableColumn) =>
  column.type === "actor" || column.type === "record";

// oxlint-disable-next-line deslop/prefer-literal-union -- Filter-bar values are arbitrary strings; this guard narrows them to presence operators.
const presenceOperator = (operator: string): operator is "is_empty" | "is_not_empty" =>
  operator === "is_empty" || operator === "is_not_empty";

/** Stored definitions must not retain people or record IDs. */
export function namedRuleFields(columns: TableColumn[]): FilterField[] {
  return columns.flatMap((column): FilterField[] => {
    if (column.retired) return [];
    if (!referenceColumn(column)) return tableFilterFields([column], []);
    return [
      {
        id: column.id,
        label: column.name,
        icon: column.type === "actor" ? Users : Link2,
        kind: "option",
        operators: ["is"],
        options: [
          { value: "is_empty", label: "Empty" },
          { value: "is_not_empty", label: "Not empty" },
        ],
      },
    ];
  });
}

export function fromNamedRuleFilters(columns: TableColumn[], filters: TableFilter[]) {
  const referenceIds = new Set(
    columns.flatMap((column) => (referenceColumn(column) ? [column.id] : [])),
  );
  const grouped = Map.groupBy(
    filters,
    (filter) =>
      referenceIds.has(filter.fieldId) &&
      filter.value === undefined &&
      presenceOperator(filter.operator),
  );
  const result = fromTableFilters(columns, grouped.get(false) ?? []);
  for (const filter of grouped.get(true) ?? []) {
    result.value[filter.fieldId] = { operator: "is", values: [filter.operator] };
  }
  return result;
}

export function toNamedRuleFilters(
  columns: TableColumn[],
  value: FilterValue,
  additional: TableFilter[],
): TableFilter[] {
  const filters = toTableFilters(
    columns.filter((column) => !referenceColumn(column)),
    value,
  );
  for (const column of columns.filter(referenceColumn)) {
    const clause = value[column.id];
    if (!clause?.values.length) continue;
    const operator = clause.values[0]!;
    if (!presenceOperator(operator))
      throw new Error("Rules can only check whether people or record cells are empty.");
    filters.push({ fieldId: column.id, operator });
  }
  const result = [...filters, ...additional];
  const referenceIds = new Set(
    columns.flatMap((column) => (referenceColumn(column) ? [column.id] : [])),
  );
  if (
    result.some(
      (filter) =>
        referenceIds.has(filter.fieldId) &&
        (filter.value !== undefined || !presenceOperator(filter.operator)),
    )
  )
    throw new Error("Rules can only check whether people or record cells are empty.");
  return result;
}

/** Normalize form values without turning an empty number into zero. */
export function actionValues(columns: TableColumn[], draft: RowValues): RowValues {
  const set: RowValues = {};
  for (const [id, value] of Object.entries(draft)) {
    const column = columns.find((item) => item.id === id && !item.retired);
    if (!column || column.type === "lookup") throw new Error("Choose an editable column.");
    if (referenceColumn(column)) throw new Error("Actions cannot set people or record cells.");
    let next = value;
    if (column.type === "number") {
      if (String(value).trim() === "") throw new Error(`Enter a number for ${column.name}.`);
      next = Number(value);
    }
    try {
      set[id] = validateCellValue(column, next);
    } catch {
      throw new Error(`Enter a valid value for ${column.name}.`);
    }
  }
  if (!Object.keys(set).length) throw new Error("Choose at least one column to change.");
  return set;
}

export function replaceNamed<T extends { id: string }>(items: T[], saved: T): T[] {
  return items.some((item) => item.id === saved.id)
    ? items.map((item) => (item.id === saved.id ? saved : item))
    : [...items, saved];
}
