import type { ReactNode } from "react";

import type {
  FilterClause,
  FilterField,
  FilterOperator,
  FilterOperators,
  FilterOption,
  FilterValue,
  OptionFilterField,
} from "./types";
import { formatShortDate, parseDateOnly } from "@/lib/format/date";

export function fieldOperators(field: FilterField): FilterOperators {
  if (field.kind === "text") return field.operators ?? ["contains", "is", "is not"];
  if (field.kind === "number")
    return field.operators ?? ["equal to", "less than", "greater than", "between"];
  return field.operators ?? ["is"];
}

export function operatorLabel(operator: FilterOperator, count: number) {
  if (count > 1 && operator === "is") return "is any of";
  if (count > 1 && operator === "is not") return "is none of";
  return operator;
}

export function withClause<Id extends string>(
  value: FilterValue<Id>,
  id: Id,
  clause: FilterClause | undefined,
): FilterValue<Id> {
  const next: FilterValue<Id> = { ...value };
  if (clause?.values.length) next[id] = clause;
  else delete next[id];
  return next;
}

export function hasClearableFilters<Id extends string>(
  fields: readonly FilterField<Id>[],
  value: FilterValue<Id>,
) {
  return fields.some((field) => !field.required && !!value[field.id]?.values.length);
}

export function canAddFilter<Id extends string>(
  fields: readonly FilterField<Id>[],
  value: FilterValue<Id>,
) {
  return fields.some((field) => !value[field.id]?.values.length);
}

export function clearFilterValue<Id extends string>(
  fields: readonly FilterField<Id>[],
  value: FilterValue<Id>,
): FilterValue<Id> {
  let next = value;
  for (const field of fields) if (!field.required) next = withClause(next, field.id, undefined);
  return next;
}

export function toggleValue(values: readonly string[], option: string) {
  return values.includes(option) ? values.filter((value) => value !== option) : [...values, option];
}

export function isOptionChecked(
  field: OptionFilterField,
  values: readonly string[],
  option: string,
) {
  return values.includes(option) !== (field.multiple === true && field.checks === "unchosen");
}

export function optionGroups(
  options: readonly FilterOption[],
  chosenOnOpen: readonly string[],
  search: string,
) {
  const groups = Map.groupBy(options, (option) => option.group);
  if (!search && !chosenOnOpen.length) return groups;
  const ranks = new Map<string, number>();
  for (const value of chosenOnOpen) {
    if (!ranks.has(value)) ranks.set(value, ranks.size);
  }
  const rank = (option: FilterOption) => ranks.get(option.value) ?? ranks.size;
  // Group before searching so a hidden first match cannot reorder group headings.
  for (const [group, items] of groups) {
    const matches = search
      ? items.filter(
          (option) =>
            option.label.toLocaleLowerCase().includes(search) ||
            option.detail?.toLocaleLowerCase().includes(search),
        )
      : items;
    if (ranks.size) matches.sort((a, b) => rank(a) - rank(b));
    if (matches.length) groups.set(group, matches);
    else groups.delete(group);
  }
  return groups;
}

export type ClauseSummary = {
  text: string;
  labels: string[];
  icons: { value: string; icon: ReactNode }[];
};

const maxSummaryIcons = 3;

export function summarizeClause(
  field: FilterField,
  clause: FilterClause,
  now: Date | number = Date.now(),
): ClauseSummary {
  if (field.kind === "number" || field.kind === "text") {
    const text = clause.values.join(" and ");
    return { text, labels: [...clause.values], icons: [] };
  }
  if (field.kind === "date") {
    const day = clause.values[0];
    const date = day ? parseDateOnly(day) : undefined;
    const text = date ? formatShortDate(date, now) : "Unknown date";
    return { text, labels: [text], icons: [] };
  }
  const chosen = selectedOptions(field.options, clause.values);
  const labels = chosen.map((option) => option?.label ?? "Unknown");
  const icons = chosen
    .flatMap((option) =>
      option?.icon === undefined ? [] : [{ value: option.value, icon: option.icon }],
    )
    .slice(0, maxSummaryIcons);
  if (labels.length === 1) return { text: labels[0] ?? "Unknown", labels, icons };
  const noun = field.pluralLabel ?? "selected";
  return { text: `${labels.length} ${noun}`, labels, icons };
}

function selectedOptions(options: readonly FilterOption[], values: readonly string[]) {
  if (values.length === 1) return [options.find((option) => option.value === values[0])];
  const missing = new Set(values);
  const matches = new Map<string, FilterOption>();
  for (const option of options) {
    const value = option.value;
    if (missing.delete(value)) matches.set(value, option);
    if (!missing.size) break;
  }
  return values.map((value) => matches.get(value));
}
