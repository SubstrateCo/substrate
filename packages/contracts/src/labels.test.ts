import { labelMutation } from "./labels.ts";
import { expect, test } from "bun:test";

test("a label assignment cannot add and remove the same label", () => {
  const assign = { organizationId: "org", action: "assign", recordId: crypto.randomUUID() };
  const id = crypto.randomUUID();
  expect(labelMutation.safeParse({ ...assign, add: [id], remove: [id] }).success).toBe(false);
  expect(
    labelMutation.safeParse({ ...assign, add: [id], remove: [crypto.randomUUID()] }).success,
  ).toBe(true);
});
