import type { TableColumn, TableFilter } from "@substrate/contracts/tables/input";

import type { TableActor } from "./types";
import type { FilterClause, FilterField, FilterValue } from "@/components/filters/types";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { CalendarDays, Check, Hash, ListFilter, Type, Users } from "lucide-react";

export function tableFilterFields(columns: TableColumn[], actors: TableActor[]): FilterField[] {
  return columns.flatMap((column) => (column.retired ? [] : (filterField(column, actors) ?? [])));
}

function filterField(column: TableColumn, actors: TableActor[]): FilterField | undefined {
  const base = { id: column.id, label: column.name };
  const eqOps = ["is", "is not"] as const;
  switch (column.type) {
    case "record":
    case "lookup":
      return undefined;
    case "number":
      return {
        ...base,
        icon: Hash,
        kind: "number",
        numeric: "decimal",
        operators: ["equal to", "less than", "greater than"],
      };
    case "date":
      return {
        ...base,
        icon: CalendarDays,
        kind: "date",
        operators: ["is", "is before", "is after"],
      };
    case "checkbox":
      return {
        ...base,
        icon: Check,
        kind: "option",
        operators: [...eqOps],
        options: [
          { value: "true", label: "Checked" },
          { value: "false", label: "Unchecked" },
        ],
      };
    case "actor":
      return {
        ...base,
        icon: Users,
        kind: "option",
        multiple: true,
        operators: [...eqOps],
        options: actorFilterOptions(actors),
      };
    case "select":
    case "multi_select":
      return {
        ...base,
        icon: ListFilter,
        kind: "option",
        multiple: true,
        operators: [...eqOps],
        options: column.options.map((o) => ({ value: o.id, label: o.name })),
      };
    case "datetime":
      return { ...base, icon: CalendarDays, kind: "text", operators: [...eqOps] };
    case "text":
    case "url":
      return { ...base, icon: Type, kind: "text" };
  }
}

const toOperatorMap: Partial<Record<FilterClause["operator"], TableFilter["operator"]>> = {
  contains: "contains",
  "is not": "neq",
  "less than": "lt",
  "is before": "lt",
  "greater than": "gt",
  "is after": "gt",
};

export function toTableFilters(columns: TableColumn[], value: FilterValue): TableFilter[] {
  return columns.flatMap((column): TableFilter[] => {
    const clause = value[column.id];
    if (!clause?.values.length) return [];
    if (column.type === "actor" || column.type === "select" || column.type === "multi_select")
      return [
        {
          fieldId: column.id,
          operator: clause.operator === "is not" ? "none_of" : "any_of",
          value: [...clause.values],
        },
      ];
    let compared: TableFilter["value"] = clause.values[0]!;
    if (column.type === "number") compared = Number(compared);
    else if (column.type === "checkbox") compared = compared === "true";
    return [
      { fieldId: column.id, operator: toOperatorMap[clause.operator] ?? "eq", value: compared },
    ];
  });
}

function fromOperator(
  operator: TableFilter["operator"],
  isNumber: boolean,
): FilterClause["operator"] | undefined {
  switch (operator) {
    case "contains":
      return "contains";
    case "eq":
      return isNumber ? "equal to" : "is";
    case "neq":
      return "is not";
    case "lt":
      return isNumber ? "less than" : "is before";
    case "gt":
      return isNumber ? "greater than" : "is after";
    case "any_of":
      return "is";
    case "none_of":
      return "is not";
    case "gte":
    case "lte":
    case "is_empty":
    case "is_not_empty":
      return undefined;
  }
}

export function fromTableFilters(columns: TableColumn[], filters: TableFilter[]) {
  const value: FilterValue = {};
  const additional: TableFilter[] = [];
  if (!filters.length) return { value, additional };
  const byId = new Map(columns.map((column) => [column.id, column]));
  const byField = Map.groupBy(filters, (filter) => filter.fieldId);
  for (const filter of filters) {
    const column = byId.get(filter.fieldId);
    const operator = fromOperator(filter.operator, column?.type === "number");
    const field = column && filterField(column, []);
    const supported =
      field &&
      operator &&
      (!field.operators || field.operators.some((candidate) => candidate === operator));
    if (!supported || filter.value === undefined || byField.get(filter.fieldId)?.length !== 1) {
      additional.push(filter);
      continue;
    }
    value[filter.fieldId] = {
      operator,
      values: Array.isArray(filter.value) ? filter.value : [String(filter.value)],
    };
  }
  return { value, additional };
}
