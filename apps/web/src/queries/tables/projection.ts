import type { RowCells } from "@substrate/contracts/tables/input";

export function projectRow<T extends { values: RowCells }>(
  row: T,
  visible?: ReadonlySet<string>,
): T {
  if (!visible) return row;
  const values: RowCells = {};
  for (const id of Object.keys(row.values)) {
    if (visible.has(id)) values[id] = row.values[id]!;
  }
  return { ...row, values };
}
