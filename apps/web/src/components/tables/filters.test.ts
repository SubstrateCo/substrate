import { columnDefinition } from "@substrate/contracts/tables/input";

import { fromTableFilters, toTableFilters } from "./filters";
import { expect, test } from "bun:test";

test("table filters preserve decimal fractions and boolean false", () => {
  const number = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Rate",
    type: "number",
    format: "percent",
  });
  const checkbox = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Approved",
    type: "checkbox",
  });
  expect(
    toTableFilters([number, checkbox], {
      [number.id]: { operator: "less than", values: ["0.255"] },
      [checkbox.id]: { operator: "is", values: ["false"] },
    }),
  ).toEqual([
    { fieldId: number.id, operator: "lt", value: 0.255 },
    { fieldId: checkbox.id, operator: "eq", value: false },
  ]);
});

test("saved predicates unsupported by an editor remain active rather than silently disappearing", () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Amount",
    type: "number",
  });
  for (const operator of ["gte", "neq"] as const) {
    const filter = { fieldId: column.id, operator, value: 100 };
    expect(fromTableFilters([column], [filter])).toEqual({ value: {}, additional: [filter] });
  }
});

test("a saved range keeps both bounds when the filter bar has one slot per column", () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Amount",
    type: "number",
  });
  const bounds = [
    { fieldId: column.id, operator: "gt" as const, value: 100 },
    { fieldId: column.id, operator: "lt" as const, value: 500 },
  ];
  expect(fromTableFilters([column], bounds)).toEqual({ value: {}, additional: bounds });
});
