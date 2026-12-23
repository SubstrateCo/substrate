import { mcpTools } from "./index.ts";
import { expect, test } from "bun:test";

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
    expect(parsed.records[0]).toEqual({ ...plain.records[0], extensions });
    expect(plain.records[0]).not.toHaveProperty("extensions");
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
