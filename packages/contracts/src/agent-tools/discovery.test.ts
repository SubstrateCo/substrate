import { appIds } from "../apps/index.ts";
import { searchOperations } from "../harness-runtime/mcp/discovery.ts";
import { agentToolProvider } from "./provider.ts";
import { leaseTools } from "./tools/registry.ts";
import { expect, test } from "bun:test";

const provider = agentToolProvider();
const operations = new Map(
  leaseTools("main", appIds).map((name) => [name, provider.describe(name)!]),
);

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
  expect(searchOperations(operations, { query }).items[0]?.name).toBe(name);
});
