import {
  cellReferences,
  type RowCells,
  type RowValues,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { ValidationError } from "../../errors";

/** Guard both setting and clearing: clearing a cell is still a write. */
export function validateCellWrites(
  columns: TableColumn[],
  set: RowValues,
  clear: string[] = [],
  before: RowCells = {},
) {
  const byId = new Map(columns.map((column) => [column.id, column]));
  for (const id of new Set([...Object.keys(set), ...clear])) {
    const column = byId.get(id);
    if (!column) throw new ValidationError(`Column ${id} is not in this table. Reload its schema.`);
    if (column.retired) throw new ValidationError(`"${column.name}" is retired. Restore it first.`);
    if (column.type === "lookup") throw new ValidationError("Lookup fields are read-only.");
    if (column.type !== "record") continue;
    const previous = cellReferences(before[id]);
    const chosen = set[id];
    const ids = Array.isArray(chosen) ? chosen : [];
    if (previous.some((reference) => reference.title === null && !ids.includes(reference.entityId)))
      throw new ValidationError("Keep references to records you cannot open.");
  }
}
