import { formatDateTime, formatDueDate } from "../format/date.ts";
import { numberFormat } from "../format/number.ts";
import { recordTypes } from "../records/registry.ts";
import {
  cellReferences,
  validateCellValue,
  writtenCellValue,
  type CellValue,
  type ReadCellValue,
  type RecordReference,
  type TableColumn,
} from "./input.ts";
import { z } from "zod";

/** Who an actor cell can name: the people a table offers. */
type NamedActor = { entityId: string; name: string };

/** A reference's label. A record the reader cannot open shows its type, never its name. */
export function referenceLabel(reference: RecordReference) {
  return reference.title ?? `${recordTypes[reference.entityType].label} you can't open`;
}

export function cellText(
  column: TableColumn,
  value: ReadCellValue | undefined,
  actors: readonly NamedActor[],
): string {
  if (column.type === "record")
    return cellReferences(value).map(referenceLabel).join(", ") || "Not set";
  return storedCellText(column, writtenCellValue(value), actors);
}

function storedCellText(
  column: Exclude<TableColumn, { type: "record" }>,
  value: CellValue | undefined,
  actors: readonly NamedActor[],
): string {
  if (value === undefined) return "Not set";
  switch (column.type) {
    case "number": {
      const parsed = z.number().safeParse(value);
      if (!parsed.success) return "Invalid number";
      return numberFormat(undefined, {
        style: column.format === "number" ? "decimal" : column.format,
        currency: column.format === "currency" ? column.currency : undefined,
        minimumFractionDigits: column.decimals,
        maximumFractionDigits: column.decimals,
      }).format(parsed.data);
    }
    case "actor":
      return Array.isArray(value)
        ? value
            .map((id) => {
              const actor = actors.find((actor) => actor.entityId === id);
              return actor?.name ?? "Unavailable assignee";
            })
            .join(", ") || "Not set"
        : "Not set";

    case "select":
      return column.options.find((option) => option.id === value)?.name ?? "Not set";
    case "multi_select":
      return Array.isArray(value)
        ? value
            .map(
              (id) =>
                column.options.find((option) => option.id === id)?.name ?? "Unavailable option",
            )
            .join(", ") || "Not set"
        : "Not set";
    case "checkbox":
      return value === true ? "Checked" : "Unchecked";
    case "date":
      return formatDueDate(String(value))?.label ?? String(value);
    case "datetime":
      return formatDateTime(String(value));
    case "text":
    case "url":
      return String(value);
  }
}

/**
 * The value a cell editor's draft saves: blank clears the cell, and a number draft becomes a
 * number. It throws a readable error when the draft does not fit the column.
 */
export function draftCellValue(
  column: TableColumn,
  value: CellValue | undefined,
): CellValue | undefined {
  let next = value;
  try {
    if (next !== undefined && column.type === "number") {
      if (next === "") next = undefined;
      else if (String(next).trim() === "") throw new Error("Enter a number.");
      else next = Number(next);
    }
    if (
      (column.type === "date" ||
        column.type === "datetime" ||
        column.type === "select" ||
        column.type === "url") &&
      next === ""
    )
      next = undefined;
    if (next !== undefined) next = validateCellValue(column, next);
  } catch {
    throw new Error(`Enter a valid ${column.type} value.`);
  }
  return next;
}
