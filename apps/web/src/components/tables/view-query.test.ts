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

test("default and saved views scan active columns once", () => {
  let reads = 0;
  const ids = Array.from({ length: 50 }, () => crypto.randomUUID());
  const fields = ids.map((id) => ({
    ...name,
    get id() {
      reads++;
      return id;
    },
  }));
  const view = viewDefinition.parse({
    id: crypto.randomUUID(),
    name: "Reversed",
    visibleColumnIds: ids.toReversed(),
  });
  expect(viewQuery(fields, undefined).visible).toEqual(ids);
  expect(viewQuery(fields, view).visible).toEqual(ids.toReversed());
  expect(reads).toBeLessThanOrEqual(2 * fields.length);
});

test("a saved sort without a column selection shows the active columns", () => {
  const view = viewDefinition.parse({
    id: crypto.randomUUID(),
    name: "Highest budget",
    sort: { fieldId: budget.id, direction: "desc" },
  });
  expect(viewQuery(columns, view).visible).toEqual([name.id, budget.id]);
});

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
  expect(viewChanged(columns, query, { ...view, name: "Large budgets" })).toBe(false);
});

test("saved column order survives reload without showing retired or missing columns", () => {
  const view = viewDefinition.parse({
    id: crypto.randomUUID(),
    name: "Reordered",
    visibleColumnIds: [budget.id, name.id, crypto.randomUUID()],
  });
  expect(viewQuery(columns, view).visible).toEqual([budget.id, name.id]);
  expect(viewQuery([{ ...name, retired: true }, budget], view).visible).toEqual([budget.id]);
  expect(viewQuery([{ ...name, retired: true }, budget], undefined).visible).toEqual([budget.id]);
  const all = viewQuery(columns, undefined);
  expect(viewChanged(columns, { ...all, visible: [budget.id, name.id] }, undefined)).toBe(true);
});
