import type { TableColumn, TableFilter } from "@substrate/contracts/tables/input";

import type { TableActor } from "./types";
import type { FilterClause, FilterField, FilterValue } from "@/components/filters/types";
import { CalendarDays, Check, Hash, ListFilter, Type, Users } from "lucide-react";

/**
 * The filter bar's fields. Record columns have no field: their filters need record IDs, so a
 * saved view's record filter stays an advanced filter.
 */
export function tableFilterFields(columns: TableColumn[], actors: TableActor[]): FilterField[] {
  return columns.flatMap((column) => {
    const field = filterField(column, actors);
    return field ? [field] : [];
  });
}

function filterField(column: TableColumn, actors: TableActor[]): FilterField | undefined {
  const base = { id: column.id, label: column.name };
  switch (column.type) {
    case "record":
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
        operators: ["is", "is not"],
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
        operators: ["is", "is not"],
        options: actors.map((actor) => ({
          value: actor.entityId,
          label: actor.name,
          group: actor.type === "agent" ? "Agents" : "People",
        })),
      };
    case "select":
    case "multi_select":
      return {
        ...base,
        icon: ListFilter,
        kind: "option",
        multiple: true,
        operators: ["is", "is not"],
        options: column.options.map((option) => ({ value: option.id, label: option.name })),
      };
    case "datetime":
      return { ...base, icon: CalendarDays, kind: "text", operators: ["is", "is not"] };
    case "text":
    case "url":
      return { ...base, icon: Type, kind: "text" };
  }
}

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
    const operators: Partial<Record<FilterClause["operator"], TableFilter["operator"]>> = {
      contains: "contains",
      "is not": "neq",
      "less than": "lt",
      "is before": "lt",
      "greater than": "gt",
      "is after": "gt",
    };
    const operator = operators[clause.operator] ?? "eq";
    let compared: TableFilter["value"] = clause.values[0]!;
    if (column.type === "number") compared = Number(compared);
    if (column.type === "checkbox") compared = compared === "true";
    return [{ fieldId: column.id, operator, value: compared }];
  });
}

export function fromTableFilters(columns: TableColumn[], filters: TableFilter[]) {
  const value: FilterValue = {};
  const additional: TableFilter[] = [];
  for (const filter of filters) {
    const column = columns.find((column) => column.id === filter.fieldId);
    let operator: FilterClause["operator"] | undefined;
    if (filter.operator === "contains") operator = "contains";
    if (filter.operator === "eq") operator = column?.type === "number" ? "equal to" : "is";
    if (filter.operator === "neq") operator = "is not";
    if (filter.operator === "lt") operator = column?.type === "number" ? "less than" : "is before";
    if (filter.operator === "gt")
      operator = column?.type === "number" ? "greater than" : "is after";
    if (filter.operator === "any_of") operator = "is";
    if (filter.operator === "none_of") operator = "is not";
    if (!column || !operator || filter.value === undefined) {
      additional.push(filter);
      continue;
    }
    const field = filterField(column, []);
    const supported =
      !!field && (!field.operators || field.operators.some((candidate) => candidate === operator));
    if (!supported || (column.type === "number" && filter.operator === "neq")) {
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
