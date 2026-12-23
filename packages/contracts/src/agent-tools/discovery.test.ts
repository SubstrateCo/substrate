import { appIds } from "../apps/index.ts";
import { searchOperations } from "../harness-runtime/mcp/discovery.ts";
import { agentToolProvider } from "./provider.ts";
import { operationCatalog } from "./tools/operations.ts";
import { externalServerTools, leaseTools } from "./tools/registry.ts";
import { expect, test } from "bun:test";

const provider = agentToolProvider();
const operations = new Map(
  leaseTools("main", appIds).map((name) => [name, provider.describe(name)!]),
);
const catalog = operationCatalog([...operations.keys()]);

test("subject discovery distinguishes lifecycle, approval, configuration and row commands", () => {
  const actions = (subject: string) =>
    searchOperations(operations, { subject }, undefined, catalog).operations!;
  expect(actions("Tasks")).toContainEqual({
    action: "create",
    name: "create_tasks",
    batchLimit: 100,
  });
  expect(actions("task")).toContainEqual({
    action: "delete",
    name: "delete_records",
    batchLimit: 100,
    approval: "owner",
  });
  expect(actions("companies").some(({ action }) => action === "delete")).toBe(false);
  expect(actions("table rows")).toEqual(actions("table_row"));
  expect(actions("table_row").map(({ name }) => name)).toEqual(
    expect.arrayContaining(["delete_table_rows", "read_object_configuration"]),
  );
  expect(actions("table").some(({ action }) => action === "archive")).toBe(false);
});

test("disabled objects and unavailable operations stay out of both catalogs", () => {
  for (const names of [leaseTools("main"), externalServerTools([])]) {
    const limited = operationCatalog(names);
    const available = new Set<string>(names);
    for (const actions of limited.subjects.values())
      for (const { name } of actions) expect(available.has(name)).toBe(true);
    expect(
      searchOperations(operations, { query: "create tasks" }, undefined, limited).items,
    ).toEqual([]);
    expect(
      searchOperations(operations, { subject: "tasks" }, undefined, limited).operations,
    ).toEqual([]);
  }
});

test("empty search focuses on workspace tools; explicit categories and exact names stay reachable", () => {
  const discover = (input: Record<string, string>) =>
    searchOperations(operations, input, undefined, catalog);
  expect(discover({}).items.map(({ name }) => name)).toEqual([
    "search",
    "get_record",
    "list_related",
    "list_activity",
    "list_responsible_records",
  ]);
  expect(discover({ category: "configuration" }).items.map(({ name }) => name)).toContain(
    "publish_object_configuration",
  );
  expect(discover({ name: "publish_object_configuration" }).tool?.name).toBe(
    "publish_object_configuration",
  );
  expect(discover({ query: "archive companies" }).items.map(({ name }) => name)).toEqual([
    "archive_records",
  ]);
});

test("partial operation names rank above mentions in descriptions", () => {
  const { items } = searchOperations(operations, { query: "updat" });
  expect(items[0]?.name).toStartWith("update_");
});

test.each([
  ["bulk update contacts", "update_contacts"],
  ["create companies", "create_companies"],
  ["update tasks", "update_tasks"],
  ["update task", "update_tasks"],
])("discovery ranks the relevant operation first for %s", (query, name) => {
  expect(searchOperations(operations, { query }, undefined, catalog).items[0]?.name).toBe(name);
});
