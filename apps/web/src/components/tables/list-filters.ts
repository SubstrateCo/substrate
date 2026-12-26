import type { FilterField, FilterValue } from "@/components/filters";
import { Archive, Rows3 } from "lucide-react";

export type TableListFilterFieldId = "rows" | "archived";

export const tableListFilterFields: FilterField<TableListFilterFieldId>[] = [
  { id: "rows", label: "Rows", icon: Rows3, kind: "number" },
  {
    id: "archived",
    label: "Status",
    icon: Archive,
    kind: "option",
    operators: ["is"],
    options: [
      { value: "false", label: "Active" },
      { value: "true", label: "Archived" },
    ],
  },
];

/** Short operator codes keep the rows filter readable in the URL. */
const operatorCodes = {
  lt: "less than",
  eq: "equal to",
  gt: "greater than",
  between: "between",
} as const;

export function rowsFilterFromSearch(value?: string): FilterValue<TableListFilterFieldId> {
  if (!value) return {};
  const [code, numbers = ""] = value.split(":");
  const operator = Object.entries(operatorCodes).find(([key]) => key === code)?.[1];
  const values = numbers.split(",");
  if (!operator || numbers === "" || values.some((number) => !number.trim())) return {};
  return { rows: { operator, values } };
}

export function rowsSearchFromFilter(
  value: FilterValue<TableListFilterFieldId>,
): string | undefined {
  const clause = value.rows;
  if (!clause?.values.length) return undefined;
  const code = Object.entries(operatorCodes).find(
    ([, operator]) => operator === clause.operator,
  )?.[0];
  return code ? `${code}:${clause.values.join(",")}` : undefined;
}

export function matchesRowsFilter(
  rowCount: number,
  value: FilterValue<TableListFilterFieldId>,
): boolean {
  const clause = value.rows;
  if (!clause?.values.length) return true;
  const numbers = clause.values.map(Number);
  if (numbers.some((number) => Number.isNaN(number))) return true;
  const [first, second] = numbers;
  if (first === undefined) return true;
  if (clause.operator === "less than") return rowCount < first;
  if (clause.operator === "equal to") return rowCount === first;
  if (clause.operator === "greater than") return rowCount > first;
  if (clause.operator === "between" && second !== undefined)
    return rowCount >= first && rowCount <= second;
  return true;
}
