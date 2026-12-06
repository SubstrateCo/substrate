/** A shown row: a message article, or anything else that reports its bounds. */
export interface BoundedRow {
  getBoundingClientRect(): { top: number; bottom: number };
}

export type ReadingAnchor<Row extends BoundedRow = HTMLElement> = { node: Row; top: number };

/** The shown messages, without the placeholders that stand in for unloaded ones. */
export function messageArticles(node: HTMLElement) {
  return [...node.querySelectorAll<HTMLElement>("article:not([data-history-placeholder] article)")];
}

/**
 * The message that holds the reading position: the first one whose top is in view, or the one
 * clipped by the top edge. It runs on every scroll event, so it finds the first row that reaches
 * the viewport by binary search over the rows, which are in vertical order, instead of reading the
 * bounds of every row above it.
 */
export function readAnchor<Row extends BoundedRow>(
  viewport: { top: number; bottom: number },
  shownRows: () => readonly Row[],
  previous: ReadingAnchor<Row> | null,
  contains: (node: Row) => boolean,
): ReadingAnchor<Row> | null {
  if (previous && contains(previous.node)) {
    const bounds = previous.node.getBoundingClientRect();
    const top = bounds.top - viewport.top;
    if (top >= 0 && bounds.top < viewport.bottom && Math.abs(top - previous.top) < 0.5)
      return { node: previous.node, top };
  }
  const rows = shownRows();
  // Rows before `low` end above the viewport, so none of them can hold the position.
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rows[middle]!.getBoundingClientRect().bottom > viewport.top) high = middle;
    else low = middle + 1;
  }
  let clipped: ReadingAnchor<Row> | null = null;
  for (let index = low; index < rows.length; index++) {
    const row = rows[index]!;
    const bounds = row.getBoundingClientRect();
    // With only placeholders in view, the first message below still holds the position.
    if (bounds.top >= viewport.bottom)
      return clipped ?? { node: row, top: bounds.top - viewport.top };
    if (bounds.top >= viewport.top) return { node: row, top: bounds.top - viewport.top };
    if (bounds.bottom > viewport.top) clipped = { node: row, top: bounds.top - viewport.top };
  }
  return clipped;
}
