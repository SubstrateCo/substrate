import { mcpTools } from "./index.ts";
import { expect, test } from "bun:test";

test("company patches preserve omitted fields and allow explicit clears", () => {
  const input = { requestId: crypto.randomUUID(), entityId: crypto.randomUUID(), website: null };
  expect(mcpTools.update_company.input.parse(input)).toStrictEqual(input);
});

test("customer write tools accept versioned scalar patches without changing native defaults", () => {
  const requestId = crypto.randomUUID();
  const entityId = crypto.randomUUID();
  const extensions = {
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [crypto.randomUUID()]: "North" },
  };
  const cases = [
    ["create_company", { requestId, name: "Customer" }],
    ["update_company", { requestId, entityId, summary: "Keep" }],
    ["create_contact", { requestId, displayName: "Customer" }],
    ["update_contact", { requestId, entityId, notes: "Keep" }],
  ] as const;
  for (const [tool, native] of cases) {
    const plain = mcpTools[tool].input.parse(native);
    const parsed = mcpTools[tool].input.parse({ ...native, extensions });
    expect(parsed).toEqual({ ...plain, extensions });
    expect(plain).not.toHaveProperty("extensions");
    expect(
      mcpTools[tool].input.safeParse({
        ...native,
        extensions: { ...extensions, expectedVersion: -1 },
      }).success,
    ).toBe(false);
    expect(
      mcpTools[tool].input.safeParse({ ...native, extensions: { ...extensions, references: [] } })
        .success,
    ).toBe(false);
  }
});
