import {
  columnsSchema,
  rowValues,
  validateCellValue,
  type ObjectFieldDefinition,
} from "../objects/fields.ts";
import { tableFilter, type TableFilter } from "./filters.ts";
import { z } from "zod";

const name = z.string().trim().min(1).max(100);
export const tableRule = z.strictObject({
  id: z.uuid(),
  name,
  filters: z.array(tableFilter).max(50),
});
export const tableAction = z.strictObject({
  id: z.uuid(),
  name,
  ruleId: z.uuid().optional(),
  set: rowValues,
});
export type TableRule = z.output<typeof tableRule>;
export type TableAction = z.output<typeof tableAction>;
export const tableAutomationFields = {
  rules: z.array(tableRule).max(50).optional(),
  actions: z.array(tableAction).max(50).optional(),
};

function validateFilter(column: ObjectFieldDefinition, filter: TableFilter) {
  if (column.retired || column.type === "lookup")
    throw new Error("Rules require active, filterable columns.");
  const { operator, value } = filter;
  if (column.type === "record" || column.type === "actor") {
    if ((operator !== "is_empty" && operator !== "is_not_empty") || value !== undefined)
      throw new Error(
        "Stored rules cannot contain actor or record IDs. Use is_empty or is_not_empty without a value.",
      );
    return;
  }
  if (operator === "is_empty" || operator === "is_not_empty") return;
  if (column.type === "multi_select") {
    if (operator !== "any_of" && operator !== "none_of")
      throw new Error(
        "Use any_of, none_of or an empty-value operator for reference and list cells.",
      );
    z.array(z.uuid()).min(1).parse(value);
    validateCellValue(column, rowValues.valueType.parse(value));
    return;
  }
  if (operator === "any_of" || operator === "none_of") {
    if (column.type !== "select")
      throw new Error("Use any_of or none_of only with option or reference cells.");
    for (const id of z.array(z.uuid()).min(1).parse(value)) validateCellValue(column, id);
    return;
  }
  if (operator === "contains" && column.type !== "text" && column.type !== "url")
    throw new Error("Contains requires a text or URL column.");
  if (
    ["gt", "gte", "lt", "lte"].includes(operator) &&
    !["number", "date", "datetime"].includes(column.type)
  )
    throw new Error("Range filters require a number or date column.");
  if (column.type === "url") z.string().parse(value);
  else validateCellValue(column, rowValues.valueType.parse(value));
}

/** Validate executable definitions against the complete resulting table schema. */
export function validateTableAutomation(input: {
  columns: ObjectFieldDefinition[];
  rules?: TableRule[];
  actions?: TableAction[];
}): void {
  const {
    columns,
    rules = [],
    actions = [],
  } = z
    .strictObject({
      columns: columnsSchema,
      ...tableAutomationFields,
    })
    .parse(input);
  for (const [label, items] of [
    ["rule", rules],
    ["action", actions],
  ] as const) {
    if (new Set(items.map((item) => item.id)).size !== items.length)
      throw new Error(`Use each ${label} ID once.`);
    if (new Set(items.map((item) => item.name.toLowerCase())).size !== items.length)
      throw new Error(`Use each ${label} name once.`);
  }
  const byId = new Map(columns.map((column) => [column.id, column]));
  for (const rule of rules) {
    if (new Set(rule.filters.map((filter) => filter.fieldId)).size !== rule.filters.length)
      throw new Error("Use one filter per column in a rule.");
    for (const filter of rule.filters) {
      const column = byId.get(filter.fieldId);
      if (!column) throw new Error("A rule refers to a missing column. Choose an existing column.");
      validateFilter(column, filter);
    }
  }
  for (const action of actions) {
    if (action.ruleId && !rules.some((rule) => rule.id === action.ruleId))
      throw new Error("An action refers to a missing rule. Choose an existing rule.");
    if (!Object.keys(action.set).length) throw new Error("An action must set at least one cell.");
    for (const [fieldId, value] of Object.entries(action.set)) {
      const column = byId.get(fieldId);
      if (!column)
        throw new Error("An action refers to a missing column. Choose an existing column.");
      if (column.type === "record" || column.type === "actor")
        throw new Error(
          "Stored actions cannot set actor or record cells. Write references through a row mutation.",
        );
      validateCellValue(column, value);
    }
  }
}
