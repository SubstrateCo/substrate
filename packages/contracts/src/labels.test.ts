import { labelMutation } from "./labels.ts";
import { expect, test } from "bun:test";

test("a label assignment must change at least one label in only one direction", () => {
  const assign = { organizationId: "org", action: "assign", recordId: crypto.randomUUID() };
  const id = crypto.randomUUID();
  expect(labelMutation.safeParse({ ...assign, add: [], remove: [] }).success).toBe(false);
  expect(labelMutation.safeParse({ ...assign, add: [id], remove: [id] }).success).toBe(false);
  expect(
    labelMutation.safeParse({ ...assign, add: [id], remove: [crypto.randomUUID()] }).success,
  ).toBe(true);
});

test("restoring a label is a valid update on its own", () => {
  const update = { organizationId: "org", action: "update", id: crypto.randomUUID() };
  expect(labelMutation.safeParse(update).success).toBe(false);
  expect(labelMutation.safeParse({ ...update, archived: false }).success).toBe(true);
});
