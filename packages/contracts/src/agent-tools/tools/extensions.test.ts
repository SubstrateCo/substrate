import type { JsonValue } from "../../json.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { mcpTools } from "./index.ts";
import { recordMetadata } from "./object-metadata.ts";
import { expect, test } from "bun:test";

test("metadata accepts resolved cells but write inputs and receipts stay scalar-only", () => {
  const id = crypto.randomUUID();
  const reference = { entityType: "actor", entityId: crypto.randomUUID(), title: "Alice" };
  const metadata = (cell: JsonValue) => ({
    objects: [],
    relations: { schemaVersion: 1, version: 2, fields: [], values: { [id]: cell } },
  });
  for (const cell of [
    [reference],
    [{ ...reference, entityType: "project" }],
    { type: "lookup", values: [false, 0, null, "North"] },
  ]) {
    const input = metadata(cell);
    expect<unknown>(recordMetadata.parse(input)).toEqual(input);
    expect(scalarExtensionResult.safeParse(input.relations).success).toBe(false);
    expect(
      scalarExtensionWrite.safeParse({
        expectedSchemaVersion: 1,
        expectedVersion: 2,
        set: input.relations.values,
      }).success,
    ).toBe(false);
  }
  expect(recordMetadata.safeParse(metadata([{ ...reference, title: null }])).success).toBe(false);
  expect(recordMetadata.safeParse(metadata({ type: "lookup", values: [reference] })).success).toBe(
    false,
  );
});

test("company patches preserve omitted fields and allow explicit clears", () => {
  const input = {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: crypto.randomUUID(), changes: { website: null } }],
  };
  expect(mcpTools.update_companies.input.parse(input)).toStrictEqual(input);
});

test("customer write tools accept versioned scalar patches without changing native defaults", () => {
  const requestId = crypto.randomUUID();
  const recordId = crypto.randomUUID();
  const extensions = {
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [crypto.randomUUID()]: "North" },
  };
  const cases = [
    ["create_companies", { name: "Customer" }],
    ["create_contacts", { displayName: "Customer" }],
  ] as const;
  for (const [tool, native] of cases) {
    const plain = mcpTools[tool].input.parse({ requestId, records: [native] });
    const parsed = mcpTools[tool].input.parse({ requestId, records: [{ ...native, extensions }] });
    const [record] = plain.records;
    if (!record) throw new Error(`${tool} dropped the input record`);
    expect(parsed.records[0]).toEqual({ ...record, extensions });
    expect(record).not.toHaveProperty("extensions");
    expect(
      mcpTools[tool].input.safeParse({
        requestId,
        records: [{ ...native, extensions: { ...extensions, expectedVersion: -1 } }],
      }).success,
    ).toBe(false);
    expect(
      mcpTools[tool].input.safeParse({
        requestId,
        records: [{ ...native, extensions: { ...extensions, references: [] } }],
      }).success,
    ).toBe(false);
  }
  const updates = [
    ["update_companies", { summary: "Keep" }],
    ["update_contacts", { notes: "Keep" }],
  ] as const;
  for (const [tool, changes] of updates) {
    const plain = mcpTools[tool].input.parse({ requestId, updates: [{ recordId, changes }] });
    const parsed = mcpTools[tool].input.parse({
      requestId,
      updates: [{ recordId, changes: { ...changes, extensions } }],
    });
    expect(parsed.updates[0]!.changes).toEqual({ ...plain.updates[0]!.changes, extensions });
    expect(plain.updates[0]!.changes).not.toHaveProperty("extensions");
    expect(
      mcpTools[tool].input.safeParse({
        requestId,
        updates: [
          {
            recordId,
            changes: { ...changes, extensions: { ...extensions, expectedVersion: -1 } },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      mcpTools[tool].input.safeParse({
        requestId,
        updates: [
          {
            recordId,
            changes: { ...changes, extensions: { ...extensions, references: [] } },
          },
        ],
      }).success,
    ).toBe(false);
  }
});
