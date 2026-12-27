import {
  discoveryLimits,
  DiscoveryError,
  searchOperations,
  selectOperation,
  type DiscoverableTool,
} from "./discovery.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const tool = (description: string): DiscoverableTool => ({
  title: "Operation",
  description,
  input: z.strictObject({ limit: z.number().int().max(100).default(25) }),
  output: z.object({ ok: z.boolean() }),
});

const operations = new Map([
  ["list_projects", tool("List projects.")],
  ["create_tasks", tool("Create tasks in a project.")],
  ["read_file", tool("Read a file.")],
]);

test("a term in an operation's name ranks it above a term in its description", () => {
  expect(searchOperations(operations, { query: "project" })).toEqual({
    items: [
      { name: "list_projects", description: "List projects." },
      { name: "create_tasks", description: "Create tasks in a project." },
    ],
    total: 2,
    truncated: false,
  });
  expect(searchOperations(operations, {}).items.map((item) => item.name)).toEqual([
    "create_tasks",
    "list_projects",
    "read_file",
  ]);
});

test("search matches plurals and punctuation without losing exact name-word preference", () => {
  const catalog = new Map([
    ["create_category", tool("Create a category.")],
    ["list_categories", tool("List categories before you create one.")],
    ["update_entry", tool("Change one entry.")],
    ["update_entries", tool("Change several entries.")],
  ]);
  expect(
    searchOperations(catalog, { query: "CREATE categories" }).items.map((item) => item.name),
  ).toEqual(["create_category", "list_categories"]);
  expect(
    searchOperations(catalog, { query: "update_entries" }).items.map((item) => item.name),
  ).toEqual(["update_entries", "update_entry"]);
  expect(
    searchOperations(catalog, { query: "update-entry" }).items.map((item) => item.name),
  ).toEqual(["update_entry", "update_entries"]);
});

test("whole name words outrank partial matches and partial queries still work", () => {
  const catalog = new Map([
    ["read_file", tool("Read a file.")],
    ["read_profile", tool("Read a profile.")],
  ]);
  expect(searchOperations(catalog, { query: "prof" }).items[0]?.name).toBe("read_profile");
  expect(searchOperations(catalog, { query: "file" }).items[0]?.name).toBe("read_file");
  expect(searchOperations(catalog, { query: "files" }).items.map((item) => item.name)).toEqual([
    "read_file",
  ]);
});

test("previews stay within the result size, and truncated says that more matched", () => {
  const long = new Map(
    Array.from({ length: 8 }, (_, index) => [`operation_${index}`, tool("é".repeat(1_000))]),
  );
  const result = searchOperations(long, { limit: 8 });
  expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(
    discoveryLimits.resultMaxBytes,
  );
  expect(result.items.length).toBeLessThan(8);
  expect(result).toMatchObject({ total: 8, truncated: true });
  expect(result.items[0]!.description).toHaveLength(discoveryLimits.descriptionMaxCharacters);
});

test("name returns one operation's schemas, and an unknown name is refused in the caller's words", () => {
  expect(searchOperations(operations, { name: "list_projects" })).toMatchObject({
    items: [],
    total: 1,
    truncated: false,
    tool: {
      name: "list_projects",
      inputSchema: { properties: { limit: { type: "integer" } } },
      outputSchema: { type: "object" },
    },
  });
  expect(() => searchOperations(operations, { name: "missing" })).toThrow(
    new DiscoveryError("Operation unavailable on this session."),
  );
  expect(() => searchOperations(operations, { name: "missing" }, (name) => `No ${name}.`)).toThrow(
    "No missing.",
  );
  expect(() => searchOperations(operations, { name: "read_file", query: "file" })).toThrow(
    "Use name alone for exact schema lookup.",
  );
});

test("execute selects an operation and parses its input with the operation's schema", () => {
  expect(selectOperation(operations, { name: "list_projects", input: {} })).toEqual({
    name: "list_projects",
    input: { limit: 25 },
  });
  expect(() => selectOperation(operations, { name: "missing", input: {} })).toThrow(DiscoveryError);
});

test("missing operations use the host's retirement hint without resolving another operation", () => {
  const unavailable = (name: string) =>
    name === "retired_read" ? "retired_read was replaced: use read_file." : undefined;
  expect(() => searchOperations(operations, { name: "retired_read" }, unavailable)).toThrow(
    "retired_read was replaced: use read_file.",
  );
  expect(() =>
    selectOperation(operations, { name: "retired_read", input: {} }, unavailable),
  ).toThrow("retired_read was replaced: use read_file.");
  for (const name of ["private_read", "disabled_read"])
    expect(() => selectOperation(operations, { name, input: {} }, unavailable)).toThrow(
      "Operation unavailable on this session.",
    );
});

test("compact exact discovery keeps complete inputs and batches unique names in request order", () => {
  const full = searchOperations(operations, { name: "list_projects" }).tool!;
  const compact = searchOperations(operations, {
    names: ["list_projects", "read_file", "list_projects"],
    includeOutputSchema: false,
  });
  expect(compact).toEqual({
    items: [],
    total: 2,
    truncated: false,
    tools: [
      { name: full.name, description: full.description, inputSchema: full.inputSchema },
      {
        name: "read_file",
        description: "Read a file.",
        inputSchema: searchOperations(operations, { name: "read_file" }).tool!.inputSchema,
      },
    ],
  });
  expect(JSON.stringify(compact.tools![0])).not.toContain("outputSchema");
  expect(() => searchOperations(operations, { names: ["list_projects", "missing"] })).toThrow(
    "Operation unavailable on this session.",
  );
  expect(() => searchOperations(operations, { name: "read_file", names: ["read_file"] })).toThrow(
    "Use either name or names, not both.",
  );
  expect(() => searchOperations(operations, { query: "file", includeOutputSchema: false })).toThrow(
    "Use includeOutputSchema only with name or names.",
  );
});

test("execute returns the provider's safe input correction only after validation fails", () => {
  const corrected = new Map([
    [
      "operation",
      {
        ...tool("Operation."),
        inputError: () => "Use a limit of at most 100.",
      },
    ],
  ]);
  expect(() => selectOperation(corrected, { name: "operation", input: { limit: 101 } })).toThrow(
    new DiscoveryError("Use a limit of at most 100."),
  );
  expect(selectOperation(corrected, { name: "operation", input: { limit: 10 } })).toEqual({
    name: "operation",
    input: { limit: 10 },
  });
});
