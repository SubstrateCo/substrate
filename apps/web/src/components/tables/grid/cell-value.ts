import { recordTypes } from "@substrate/contracts/records";
import {
  cellReferences,
  writtenCellValue,
  type CellValue,
  type ReadCellValue,
  type RecordReference,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import type { TableActor } from "../types";
import { formatDateTime, formatDueDate } from "@/lib/format/date";
import { z } from "zod";

/** A reference's label. A record the reader cannot open shows its type, never its name. */
export function referenceLabel(reference: RecordReference) {
  return reference.title ?? `${recordTypes[reference.entityType].label} you can't open`;
}

export function cellText(
  column: TableColumn,
  value: ReadCellValue | undefined,
  actors: TableActor[],
): string {
  if (column.type === "record")
    return cellReferences(value).map(referenceLabel).join(", ") || "Not set";
  return storedCellText(column, writtenCellValue(value), actors);
}

function storedCellText(
  column: Exclude<TableColumn, { type: "record" }>,
  value: CellValue | undefined,
  actors: TableActor[],
): string {
  if (value === undefined) return "Not set";
  switch (column.type) {
    case "number": {
      const parsed = z.number().safeParse(value);
      if (!parsed.success) return "Invalid number";
      return new Intl.NumberFormat(undefined, {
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
              return actor
                ? `${actor.name}${actor.type === "agent" ? " (Agent)" : ""}`
                : "Unavailable assignee";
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
