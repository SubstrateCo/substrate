import { columnDefinition, viewDefinition } from "@substrate/contracts/tables/input";

import { viewChanged, viewQuery } from "./view-query";
import { expect, test } from "bun:test";

const name = columnDefinition.parse({
  id: crypto.randomUUID(),
  name: "Name",
  type: "text",
});
const budget = columnDefinition.parse({
  id: crypto.randomUUID(),
  name: "Budget",
  type: "number",
});
const columns = [name, budget];

test("all rows has nothing to save until a filter, sort, or column changes", () => {
  const query = viewQuery(columns, undefined);
  expect(viewChanged(columns, query, undefined)).toBe(false);
  expect(viewChanged(columns, { ...query, visible: [name.id] }, undefined)).toBe(true);
  expect(
    viewChanged(columns, { ...query, sort: { fieldId: budget.id, direction: "desc" } }, undefined),
  ).toBe(true);
  expect(
    viewChanged(
      columns,
      { ...query, filters: { [budget.id]: { operator: "greater than", values: ["5"] } } },
      undefined,
    ),
  ).toBe(true);
});

test("a saved view counts as changed when the view itself changes under the shown query", () => {
  const view = viewDefinition.parse({
    id: crypto.randomUUID(),
    name: "Big budgets",
    filters: [{ fieldId: budget.id, operator: "gt", value: 5 }],
    visibleColumnIds: [budget.id],
  });
  const query = viewQuery(columns, view);
  expect(viewChanged(columns, query, view)).toBe(false);
  expect(
    viewChanged(columns, query, { ...view, sort: { fieldId: budget.id, direction: "asc" } }),
  ).toBe(true);
  // A rename alone leaves nothing to save or reload.
  expect(viewChanged(columns, query, { ...view, name: "Large budgets" })).toBe(false);
});
