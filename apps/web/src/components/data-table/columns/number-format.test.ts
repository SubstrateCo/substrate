import type { TableColumn } from "@substrate/contracts/tables/input";

import { cellText } from "@/components/tables/grid/cell-value";
import { afterEach, expect, spyOn, test } from "bun:test";

const constructions = spyOn(Intl, "NumberFormat");

afterEach(() => constructions.mockClear());

test("a page of number cells builds one formatter, not one per cell per render", () => {
  const column: TableColumn = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Amount",
    type: "number",
    format: "currency",
    currency: "EUR",
    decimals: 2,
  };
  const names = new Map<string, string>();
  const render = () => Array.from({ length: 50 }, (_, row) => cellText(column, row * 10.5, names));
  const first = render();
  render();
  expect(first[3]).toBe(
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "EUR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(31.5),
  );
  constructions.mockClear();
  render();
  expect(constructions).toHaveBeenCalledTimes(0);
});
