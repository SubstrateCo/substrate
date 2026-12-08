import { rowCountCaption, tableRowLimit } from "./row-count";
import { expect, test } from "bun:test";

test("the row limit shows only from 80% of it", () => {
  const limit = tableRowLimit.toLocaleString();
  expect(rowCountCaption(0)).toBe("0 rows");
  expect(rowCountCaption(1)).toBe("1 row");
  expect(rowCountCaption(4)).toBe("4 rows");
  expect(rowCountCaption(7_999)).toBe(`${(7_999).toLocaleString()} rows`);
  expect(rowCountCaption(8_000)).toBe(`${(8_000).toLocaleString()} / ${limit} rows`);
  expect(rowCountCaption(tableRowLimit)).toBe(`${limit} / ${limit} rows`);
});
