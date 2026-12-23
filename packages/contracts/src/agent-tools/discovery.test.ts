import { appIds } from "../apps/index.ts";
import { searchOperations } from "../harness-runtime/mcp/discovery.ts";
import { agentToolProvider } from "./provider.ts";
import { leaseTools } from "./tools/registry.ts";
import { expect, test } from "bun:test";

const provider = agentToolProvider();
const operations = new Map(
  leaseTools("main", appIds).map((name) => [name, provider.describe(name)!]),
);

test.each([
  ["bulk update contacts", "update_contact"],
  ["create companies", "create_company"],
  ["update tasks", "update_tasks"],
  ["update task", "update_task"],
])("discovery ranks the relevant operation first for %s", (query, name) => {
  expect(searchOperations(operations, { query }).items[0]?.name).toBe(name);
});
