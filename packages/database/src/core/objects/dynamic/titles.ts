import {
  canTitleRows,
  primaryColumnTypes,
  type CellValue,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { ValidationError } from "../../../errors";

/** `entities.title` holds at most 500 PostgreSQL code points. */
export function rowTitle(primary: TableColumn | undefined, value: CellValue | undefined) {
  if (!primary || value === undefined || !canTitleRows(primary)) return "";
  const text =
    primary.type === "select"
      ? (primary.options.find((option) => option.id === value)?.name ?? "")
      : String(value);
  return Array.from(text.trim()).slice(0, 500).join("");
}

export function primaryColumn(columns: TableColumn[], primaryColumnId: string | null) {
  if (primaryColumnId === null) return undefined;
  const column = columns.find((item) => item.id === primaryColumnId);
  if (!column)
    throw new ValidationError(`Column ${primaryColumnId} is not in this table. Reload its schema.`);
  if (column.retired) throw new ValidationError("The primary column cannot be retired.");
  if (!canTitleRows(column))
    throw new ValidationError(
      `A ${column.type} column cannot title rows. Choose a ${primaryColumnTypes.join(", ")} column.`,
    );
  return column;
}

/** A select field's option labels determine its title text. */
export const optionNames = (column: TableColumn | undefined) =>
  column?.type === "select"
    ? column.options.map((option) => `${option.id}:${option.name}`).join("\n")
    : "";
