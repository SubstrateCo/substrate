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
import { numberFormat } from "@/components/data-table/columns/number-format";
import { formatDateTime, formatDueDate } from "@/lib/format/date";
import { z } from "zod";

const numericValue = z.number();

/** The text of an empty cell. The grid leaves such a cell blank; details and editors show it. */
export const notSetText = "Not set";

/** A reference's label. A record the reader cannot open shows its type, never its name. */
export function referenceLabel(reference: RecordReference) {
  return reference.title ?? `${recordTypes[reference.entityType].label} you can't open`;
}

export function actorNames(actors: readonly TableActor[]) {
  return new Map(actors.map((actor) => [actor.entityId, actor.name]));
}

export function cellText(
  column: TableColumn,
  value: ReadCellValue | undefined,
  names: ReadonlyMap<string, string>,
): string {
  if (column.type === "record")
    return cellReferences(value).map(referenceLabel).join(", ") || notSetText;
  return storedCellText(column, writtenCellValue(value), names);
}

function storedCellText(
  column: Exclude<TableColumn, { type: "record" }>,
  value: CellValue | undefined,
  names: ReadonlyMap<string, string>,
): string {
  if (value === undefined) return notSetText;
  switch (column.type) {
    case "number": {
      const parsed = numericValue.safeParse(value);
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
        ? value.map((id) => names.get(id) ?? "Unavailable assignee").join(", ") || notSetText
        : notSetText;

    case "select":
      return column.options.find((option) => option.id === value)?.name ?? notSetText;
    case "multi_select":
      return Array.isArray(value)
        ? value
            .map(
              (id) =>
                column.options.find((option) => option.id === id)?.name ?? "Unavailable option",
            )
            .join(", ") || notSetText
        : notSetText;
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
