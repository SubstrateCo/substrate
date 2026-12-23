import { tableTools } from "./tables.ts";
import { expect, test } from "bun:test";

test("table edit and approved-delete tools keep their mutation actions separate", () => {
  const base = {
    requestId: crypto.randomUUID(),
    tableId: crypto.randomUUID(),
    expectedSchemaVersion: 1,
  };
  const rowId = crypto.randomUUID();
  const create = { action: "create", sourceMessageId: crypto.randomUUID() } as const;
  const update = { action: "update", rowId, expectedVersion: 2 } as const;
  const remove = { action: "delete", rowId, expectedVersion: 2 } as const;
  expect(
    tableTools.mutate_table_rows.input.parse({ ...base, mutations: [create, update] }).mutations,
  ).toEqual([
    { ...create, values: {} },
    { ...update, set: {}, clear: [] },
  ]);
  expect(
    tableTools.delete_table_rows.input.parse({ ...base, mutations: [remove] }).mutations,
  ).toEqual([remove]);
  expect(
    tableTools.mutate_table_rows.input.safeParse({ ...base, mutations: [remove] }).success,
  ).toBe(false);
  for (const mutation of [create, update])
    expect(
      tableTools.delete_table_rows.input.safeParse({ ...base, mutations: [mutation] }).success,
    ).toBe(false);
  expect(tableTools.delete_table_rows.approval).toBe("owner");
});
