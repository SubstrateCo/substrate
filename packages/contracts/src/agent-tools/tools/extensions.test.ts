import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { expect, test } from "bun:test";

test("write inputs and receipts reject resolved cells", () => {
  const id = crypto.randomUUID();
  const reference = { entityType: "actor", entityId: crypto.randomUUID(), title: "Alice" };
  for (const cell of [
    [reference],
    [{ ...reference, entityType: "project" }],
    { type: "lookup", values: [false, 0, null, "North"] },
  ]) {
    expect(
      scalarExtensionResult.safeParse({ schemaVersion: 1, version: 2, values: { [id]: cell } })
        .success,
    ).toBe(false);
    expect(
      scalarExtensionWrite.safeParse({
        expectedSchemaVersion: 1,
        expectedVersion: 2,
        set: { [id]: cell },
      }).success,
    ).toBe(false);
  }
});
