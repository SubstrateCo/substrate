import {
  cellReferences,
  type RowCells,
  type RowValues,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { ValidationError } from "../../errors";

/** The cells one row write sets or clears. */
export interface CellWrite {
  rowId: string;
  set: RowValues;
  clear: string[];
  /** The row was created in this write, so its cells hold no references yet. */
  fresh: boolean;
}

/** Plan only named cells, in row and column order; an omitted cell stays untouched. */
export function planCellWrites<C extends TableColumn>(columns: C[], writes: CellWrite[]) {
  return writes.flatMap((write) =>
    columns.flatMap((column) => {
      if (!Object.hasOwn(write.set, column.id) && !write.clear.includes(column.id)) return [];
      const value = write.set[column.id];
      return [
        {
          write,
          column,
          rowId: write.rowId,
          columnId: column.id,
          selected: Array.isArray(value) ? value : [],
        },
      ];
    }),
  );
}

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
