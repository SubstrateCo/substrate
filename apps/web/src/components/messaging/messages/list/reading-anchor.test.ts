import { readAnchor, type BoundedRow, type ReadingAnchor } from "./reading-anchor";
import { expect, test } from "bun:test";

let reads = 0;

/** Message rows stacked from y = 0, each with its own height. */
function rows(heights: number[]): BoundedRow[] {
  let y = 0;
  return heights.map((height) => {
    const top = y;
    y += height;
    return {
      getBoundingClientRect: () => {
        reads++;
        return { top, bottom: top + height };
      },
    };
  });
}

/** The scan the list used before: every row from the top until one reaches the viewport. */
function linearAnchor(viewport: { top: number; bottom: number }, list: BoundedRow[]) {
  let clipped: ReadingAnchor<BoundedRow> | null = null;
  for (const row of list) {
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= viewport.bottom)
      return clipped ?? { node: row, top: bounds.top - viewport.top };
    if (bounds.top >= viewport.top) return { node: row, top: bounds.top - viewport.top };
    if (bounds.bottom > viewport.top) clipped = { node: row, top: bounds.top - viewport.top };
  }
  return clipped;
}

const heights = Array.from({ length: 1000 }, (_, index) => 40 + ((index * 37) % 160));
const list = rows(heights);
const total = heights.reduce((sum, height) => sum + height, 0);
const anywhere = () => true;

test("the reading anchor is the row the old scan chose, at every scroll position", () => {
  const viewports = [
    { top: 0, bottom: 800 },
    { top: 13, bottom: 813 },
    { top: total / 2 + 7, bottom: total / 2 + 807 },
    { top: total - 300, bottom: total + 500 },
    { top: total + 10, bottom: total + 810 },
    // A viewport shorter than the row under it: the clipped row holds the position.
    { top: 41, bottom: 45 },
  ];
  for (const viewport of viewports)
    expect(readAnchor(viewport, () => list, null, anywhere)).toEqual(linearAnchor(viewport, list));
  expect(readAnchor({ top: 0, bottom: 800 }, () => [], null, anywhere)).toBeNull();
});

test("a scroll event halfway down 1,000 messages reads about 20 row bounds, not 500", () => {
  const viewport = { top: total / 2, bottom: total / 2 + 800 };
  reads = 0;
  linearAnchor(viewport, list);
  const before = reads;
  reads = 0;
  readAnchor(viewport, () => list, null, anywhere);
  expect(before).toBeGreaterThan(490);
  expect(reads).toBeLessThanOrEqual(20);
});
