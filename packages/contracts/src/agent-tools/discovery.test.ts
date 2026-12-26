import { appIds } from "../apps/index.ts";
import {
  searchOperations,
  searchTool,
  selectOperation,
  type SearchResult,
} from "../harness-runtime/mcp/discovery.ts";
import type { JsonObject } from "../harness-runtime/mcp/tools.ts";
import { runtimePolicy } from "./policy.ts";
import { agentToolProvider } from "./provider.ts";
import { operationCatalog } from "./tools/operations.ts";
import { externalServerTools, leaseTools } from "./tools/registry.ts";
import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

const provider = agentToolProvider();
const operations = new Map(
  leaseTools("main", appIds).map((name) => [name, provider.describe(name)!]),
);
const catalog = operationCatalog([...operations.keys()]);

// Run the example agents receive, including JSON serialization at the output boundary.
function emit(results: SearchResult[], keep: string[] = []) {
  const recipe = runtimePolicy.match(/```js\n([\s\S]*?)\n```/)?.[1];
  if (!recipe) throw new Error("Missing discovery example");
  const json = runInNewContext(`JSON.stringify((() => {${recipe}})())`, { results, keep });
  return searchTool.output.array().parse(JSON.parse(json));
}

test("batched discovery fits 32 KiB with complete inputs for all four operations", () => {
  const id = crypto.randomUUID();
  const inputs = {
    create_tasks: { requestId: crypto.randomUUID(), records: [{ projectId: id, title: "Review" }] },
    update_tasks: {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: id, changes: { title: "Reviewed" } }],
    },
    update_projects: {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: id, changes: { name: "Launch" } }],
    },
    remember: { scope: { kind: "notes" }, text: "Check the brief before review." },
  } satisfies Record<string, JsonObject>;
  const calls = Object.entries(inputs);
  const full = calls.map(([name]) => searchOperations(operations, { name }));
  const compact = emit(full);
  const bytes = (value: SearchResult[]) => Buffer.byteLength(JSON.stringify(value));
  const emittedBytes = bytes(compact);
  expect(emittedBytes).toBeLessThanOrEqual(32 * 1024);
  expect(emittedBytes).toBeLessThan(bytes(full));
  for (const [index, [name, input]] of calls.entries()) {
    const { description, inputSchema } = full[index]!.tool!;
    const tool = compact[index]!.tool!;
    expect(tool).toEqual({ name, description, inputSchema });
    expect(selectOperation(operations, { name: tool.name, input })).toEqual({ name, input });
  }
});

test("discovery keeps requested paging schemas, preview counts and subject actions", () => {
  const results = [
    searchOperations(operations, { query: "update", limit: 1 }),
    searchOperations(operations, { subject: "tasks" }, undefined, catalog),
    searchOperations(operations, { name: "search_memory" }),
    searchOperations(operations, { name: "update_tasks" }),
  ];
  const emitted = emit(results, ["search_memory"]);
  expect(emitted.slice(0, 3)).toEqual(results.slice(0, 3));
  expect(emitted[3]!.tool).toMatchObject({ name: "update_tasks" });
  expect(emitted[3]!.tool!.outputSchema).toBeUndefined();
  expect(emitted[2]!.tool!.outputSchema).toMatchObject({
    properties: { nextCursor: { type: ["string", "null"] } },
  });
});

test("subject discovery distinguishes lifecycle, approval and configuration commands", () => {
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
  expect(actions("task").map(({ name }) => name)).toContain("read_object_configuration");
  expect(actions("table rows")).toContainEqual({
    action: "create",
    name: "mutate_custom_rows",
    batchLimit: 100,
  });
  expect(actions("table_row")).toContainEqual({
    action: "delete",
    name: "delete_custom_rows",
    batchLimit: 100,
    approval: "owner",
  });
  expect(actions("table")).toContainEqual({ action: "create", name: "create_custom_table" });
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
