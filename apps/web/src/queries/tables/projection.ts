import type { RowCells } from "@substrate/contracts/tables/input";

export function projectRow<T extends { values: RowCells }>(row: T, columnIds?: string[]): T {
  return columnIds
    ? {
        ...row,
        values: Object.fromEntries(
          Object.entries(row.values).filter(([id]) => columnIds.includes(id)),
        ),
      }
    : row;
}
