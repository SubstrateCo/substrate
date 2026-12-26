import { operationCatalog } from "./operations.ts";
import { mcpTools, toolApps } from "./registry.ts";
import { retiredToolHint } from "./retired.ts";
import { tableTools } from "./tables.ts";
import { expect, test } from "bun:test";

test("custom table list schemas retain archive state", () => {
  const listed = {
    items: [
      {
        entityId: crypto.randomUUID(),
        name: "Archived tracker",
        archived: true,
        schemaVersion: 1,
        rowCount: 0,
        views: [{ id: crypto.randomUUID(), name: "All rows" }],
      },
    ],
    nextCursor: null,
  };
  expect(tableTools.list_custom_tables.output.parse(listed)).toEqual(listed);
});

test("custom table edits and approved deletes keep their mutation actions separate", () => {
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
    tableTools.mutate_custom_rows.input.parse({ ...base, mutations: [create, update] }).mutations,
  ).toEqual([
    { ...create, values: {} },
    { ...update, set: {}, clear: [] },
  ]);
  expect(
    tableTools.delete_custom_rows.input.parse({ ...base, mutations: [remove] }).mutations,
  ).toEqual([remove]);
  expect(
    tableTools.mutate_custom_rows.input.safeParse({ ...base, mutations: [remove] }).success,
  ).toBe(false);
  for (const mutation of [create, update])
    expect(
      tableTools.delete_custom_rows.input.safeParse({ ...base, mutations: [mutation] }).success,
    ).toBe(false);
  expect(tableTools.delete_custom_rows.approval).toBe("owner");
});

test("custom table tools are gated, discoverable and do not revive retired names", () => {
  // SAFETY: Object.keys reads the statically defined custom table tool registry.
  for (const name of Object.keys(tableTools) as (keyof typeof tableTools)[])
    expect(toolApps(name)).toEqual(["tables"]);
  const operations = operationCatalog(Object.keys(mcpTools)).subjects;
  expect(operations.get("table")).toContainEqual({
    action: "create",
    name: "create_custom_table",
  });
  expect(operations.get("table_row")).toContainEqual({
    action: "delete",
    name: "delete_custom_rows",
    batchLimit: 100,
    approval: "owner",
  });
  for (const [old, replacement] of [
    ["list_tables", "list_custom_tables"],
    ["query_table_rows", "query_custom_rows"],
    ["create_table", "create_custom_table"],
    ["update_table", "configure_custom_table"],
    ["mutate_table_rows", "mutate_custom_rows"],
    ["delete_table_rows", "delete_custom_rows"],
  ]) {
    expect(Object.hasOwn(mcpTools, old!)).toBe(false);
    expect(retiredToolHint(old!)).toContain(replacement!);
  }
});
