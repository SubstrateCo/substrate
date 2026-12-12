import { columnDefinition } from "@substrate/contracts/tables/input";

import { cellText } from "./cell-value";
import { expect, spyOn, test } from "bun:test";
import { z } from "zod";

test("a numeric grid formats 500 cells without constructing per-cell number schemas", () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Count",
    type: "number",
    decimals: 0,
  });
  const schemas = spyOn(z, "number");
  try {
    const labels = Array.from({ length: 500 }, (_, i) => cellText(column, i, []));
    expect(labels).toEqual(Array.from({ length: 500 }, (_, i) => i.toLocaleString()));
    expect(schemas).not.toHaveBeenCalled();
  } finally {
    schemas.mockRestore();
  }
  expect(cellText(column, "2", [])).toBe("Invalid number");
  expect(cellText(column, undefined, [])).toBe("Not set");
});
