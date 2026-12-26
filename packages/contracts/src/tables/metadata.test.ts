import { createTable, updateTable } from "./input.ts";
import { expect, test } from "bun:test";

test("table metadata is optional, bounded and can be explicitly cleared", () => {
  const create = { requestId: crypto.randomUUID(), name: "Companies" };
  const metadata = {
    description: "A".repeat(2000),
    aliases: ["Accounts"],
    terms: [{ name: "Account", definition: "A customer company." }],
    rules: [],
    actions: [],
  };
  expect(createTable.parse({ ...create, ...metadata })).toMatchObject(metadata);
  expect(createTable.parse(create).description).toBeUndefined();
  const update = {
    requestId: crypto.randomUUID(),
    tableId: crypto.randomUUID(),
    expectedSchemaVersion: 1,
  };
  expect(updateTable.parse(update).description).toBeUndefined();
  expect(updateTable.parse(update).aliases).toBeUndefined();
  expect(updateTable.parse(update).terms).toBeUndefined();
  expect(updateTable.parse(update).rules).toBeUndefined();
  expect(updateTable.parse(update).actions).toBeUndefined();
  const clear = { description: "", aliases: [], terms: [], rules: [], actions: [] };
  expect(updateTable.parse({ ...update, ...clear })).toMatchObject(clear);
  expect(() => createTable.parse({ ...create, description: "A".repeat(2001) })).toThrow();
  expect(() => updateTable.parse({ ...update, description: "A".repeat(2001) })).toThrow();
  expect(() => createTable.parse({ ...create, terms: [{ name: "Account" }] })).toThrow();
});
