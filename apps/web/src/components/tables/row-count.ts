/** A table holds at most this many rows. */
export const tableRowLimit = 10_000;

/** The row count under a table's name. The limit shows only once the table is near it. */
export function rowCountCaption(count: number) {
  if (count >= tableRowLimit * 0.8)
    return `${count.toLocaleString()} / ${tableRowLimit.toLocaleString()} rows`;
  return `${count.toLocaleString()} ${count === 1 ? "row" : "rows"}`;
}
