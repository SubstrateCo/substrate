import {
  searchOperations,
  searchTool,
  selectOperation,
  type SearchResult,
} from "../harness-runtime/mcp/discovery.ts";
import type { JsonObject, ToolDescriptor } from "../harness-runtime/mcp/tools.ts";
import { runtimePolicy } from "./policy.ts";
import { agentToolProvider } from "./provider.ts";
import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

const provider = agentToolProvider();
const names = ["update_task", "remember", "update_project", "update_tasks"];
const operations = new Map(
  names.map((name): [string, ToolDescriptor] => [name, provider.describe(name)!]),
);
const bytes = (value: SearchResult[]) => Buffer.byteLength(JSON.stringify(value), "utf8");

function project(results: SearchResult[], needsOutput = false) {
  const recipe = runtimePolicy.match(/```js\n([\s\S]*?)\n```/)?.[1];
  expect(recipe).toBeDefined();
  // Execute the shipped example, not a second implementation of its projection.
  return searchTool.output
    .array()
    .parse(
      JSON.parse(
        runInNewContext(`JSON.stringify((() => { ${recipe} })())`, { results, needsOutput }),
      ),
    );
}

function replay(projectFirst: boolean, outputLimit: number) {
  const searches: string[] = [];
  const discover = (name: string) => {
    searches.push(name);
    return searchOperations(operations, { name });
  };
  const results = names.map(discover);
  let delivered = projectFirst ? project(results) : results;
  const initialBytes = bytes(delivered);
  let serializedBytes = initialBytes;
  const truncated = initialBytes > outputLimit;
  if (truncated) {
    // Fixed recovery policy: rediscover the batch's tools with smaller emissions.
    delivered = names.flatMap((name) => {
      const result = project([discover(name)]);
      expect(bytes(result)).toBeLessThanOrEqual(outputLimit);
      serializedBytes += bytes(result);
      return result;
    });
  }
  return {
    delivered,
    initialBytes,
    serializedBytes,
    truncations: Number(truncated),
    discoveryCalls: searches.length,
    repeatedDiscoveries: searches.length - new Set(searches).size,
  };
}

test("the discovery recipe fits a four-operation replay in 32 KiB without losing inputs", () => {
  const outputLimit = 32 * 1024;
  const before = replay(false, outputLimit);
  const after = replay(true, outputLimit);
  const compact = after.delivered;
  expect(before.initialBytes).toBeGreaterThan(outputLimit);
  expect(after.initialBytes).toBeLessThanOrEqual(outputLimit);
  expect(after.serializedBytes).toBeLessThan(before.serializedBytes);
  expect(before).toMatchObject({ truncations: 1, discoveryCalls: 8, repeatedDiscoveries: 4 });
  expect(after).toMatchObject({ truncations: 0, discoveryCalls: 4, repeatedDiscoveries: 0 });
  expect(compact).toEqual(before.delivered);
  expect(compact).toHaveLength(names.length);
  for (const [index, result] of compact.entries()) {
    const original = searchOperations(operations, { name: names[index]! }).tool!;
    expect(result).toMatchObject({ items: [], total: 1, truncated: false });
    expect(result.tool).toEqual({
      name: names[index],
      description: original.description,
      inputSchema: original.inputSchema,
    });
  }
  const id = "00000000-0000-4000-8000-000000000001";
  const inputs: JsonObject[] = [
    { requestId: id, taskId: id, changes: { title: "Updated task" } },
    { scope: { kind: "notes" }, text: "Verified procedure for this work." },
    { requestId: id, projectId: id, changes: { name: "Updated project" } },
    { requestId: id, updates: [{ taskId: id, changes: { title: "Updated task" } }] },
  ];
  const dispatched = compact.map(({ tool }, index) =>
    selectOperation(operations, { name: tool!.name, input: inputs[index]! }),
  );
  expect(dispatched.map(({ name, input }) => ({ name, input }))).toEqual(
    names.map((name, index) => ({ name, input: inputs[index] })),
  );
  console.info(
    `Discovery replay: ${before.initialBytes} -> ${after.initialBytes} initial JSON bytes; ` +
      `${before.serializedBytes} -> ${after.serializedBytes} total JSON bytes; ` +
      `32 KiB simulated limit; truncations ${before.truncations} -> ${after.truncations}; ` +
      `inner lookups ${before.discoveryCalls} -> ${after.discoveryCalls}; ` +
      `repeated lookups ${before.repeatedDiscoveries} -> ${after.repeatedDiscoveries}.`,
  );
});

test("the recipe retains needed output schemas and preview completeness", () => {
  const results = [
    searchOperations(operations, { query: "update", limit: 1 }),
    searchOperations(new Map([["search_memory", provider.describe("search_memory")!]]), {
      name: "search_memory",
    }),
  ];
  const compact = project(results, true);
  expect(bytes(compact)).toBeLessThanOrEqual(32 * 1024);
  expect(compact).toEqual(results);
  expect(compact[0]).toMatchObject({ total: 3, truncated: true });
  expect(compact[1]!.tool!.outputSchema).toMatchObject({
    properties: { nextCursor: { type: ["string", "null"] } },
  });
});
