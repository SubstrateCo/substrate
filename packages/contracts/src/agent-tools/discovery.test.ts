import { appIds } from "../apps/index.ts";
import { searchOperations, selectOperation } from "../harness-runtime/mcp/discovery.ts";
import type { JsonObject } from "../harness-runtime/mcp/tools.ts";
import { sidebarRecordTypes } from "../records/registry.ts";
import { agentToolProvider } from "./provider.ts";
import { operationCatalog } from "./tools/operations.ts";
import { externalServerTools, leaseTools, toolBatches } from "./tools/registry.ts";
import { expect, test } from "bun:test";

const provider = agentToolProvider();
const operations = new Map(
  leaseTools("main", appIds).map((name) => [name, provider.describe(name)!]),
);
const catalog = operationCatalog([...operations.keys()]);

test("sidebar-capable records advertise the shared grouping tools", () => {
  for (const subject of sidebarRecordTypes) {
    const actions = searchOperations(operations, { subject }, undefined, catalog).operations!;
    expect(actions).toContainEqual({ action: "groups", name: "list_sidebar_sections" });
    expect(actions).toContainEqual({
      action: "group",
      name: "update_sidebar_sections",
      batchLimit: 50,
    });
  }
  const actions = searchOperations(
    operations,
    { subject: "contact" },
    undefined,
    catalog,
  ).operations!;
  expect(actions.some(({ name }) => name === "update_sidebar_sections")).toBe(false);
});

test("advertised batch limits match the public input each agent receives", () => {
  for (const [name, batch] of Object.entries(toolBatches)) {
    const result = searchOperations(operations, { name, includeOutputSchema: false });
    expect(result.tool?.inputSchema).toMatchObject({
      properties: { [batch.field]: { type: "array", maxItems: batch.limit } },
    });
  }
});

test("opening a known record needs less than 2 KiB of discovery JSON", () => {
  const result = searchOperations(operations, { name: "get_records", includeOutputSchema: false });
  expect(result.tool?.inputSchema).toMatchObject({ properties: { recordId: { format: "uuid" } } });
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(2048);
});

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
  const compact = searchOperations(operations, {
    names: calls.map(([name]) => name),
    includeOutputSchema: false,
  });
  const bytes = (value: typeof compact | typeof full) => Buffer.byteLength(JSON.stringify(value));
  const emittedBytes = bytes(compact);
  expect(emittedBytes).toBeLessThanOrEqual(32 * 1024);
  expect(emittedBytes).toBeLessThan(bytes(full));
  for (const [index, [name, input]] of calls.entries()) {
    const { description, inputSchema } = full[index]!.tool!;
    const tool = compact.tools![index]!;
    expect(tool).toEqual({ name, description, inputSchema });
    expect(selectOperation(operations, { name: tool.name, input })).toEqual({ name, input });
  }
});

test("compact discovery can load paging output separately without changing complete input schemas", () => {
  const compact = searchOperations(operations, {
    names: ["search_memory", "update_tasks"],
    includeOutputSchema: false,
  });
  const paging = searchOperations(operations, {
    name: "search_memory",
    includeOutputSchema: true,
  }).tool!;
  expect(paging.inputSchema).toEqual(compact.tools![0]!.inputSchema);
  expect(paging.outputSchema).toMatchObject({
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
    name: "update_custom_rows",
    batchLimit: 100,
  });
  expect(actions("table_row")).toContainEqual({
    action: "delete",
    name: "delete_custom_rows",
    batchLimit: 100,
    approval: "owner",
  });
  expect(actions("table")).toContainEqual({
    action: "create",
    name: "create_custom_tables",
    batchLimit: 20,
  });
  expect(actions("subscriptions")).toContainEqual({
    action: "update",
    name: "update_subscriptions",
    batchLimit: 50,
  });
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
    "get_records",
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
  ["insert table rows", "update_custom_rows"],
  ["insert rows", "update_custom_rows"],
  ["batch insert rows", "update_custom_rows"],
  ["update contacts in bulk", "update_contacts"],
  ["edit contacts", "update_contacts"],
  ["remove tasks", "delete_records"],
])("discovery ranks the relevant operation first for %s", (query, name) => {
  expect(searchOperations(operations, { query }, undefined, catalog).items[0]?.name).toBe(name);
});

test.each(["delete contacts", "bulk delete companies", "batch remove contacts"])(
  "unsupported action discovery cannot suggest another operation for %s",
  (query) => {
    expect(searchOperations(operations, { query }, undefined, catalog)).toEqual({
      items: [],
      total: 0,
      truncated: false,
    });
  },
);
