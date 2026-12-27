import { updateAgentInput } from "./catalog.ts";
import { saveAgentInput } from "./input.ts";
import { expect, test } from "bun:test";

test("agent creation and settings edits require an explicit boolean to change the default", () => {
  const create = {
    name: "Helper",
    instructions: "Help",
    harness: "opencode",
    enabled: true,
  };
  const update = { id: "11111111-1111-4111-8111-111111111111", name: "Helper" };
  for (const [schema, input] of [
    [saveAgentInput, create],
    [updateAgentInput, update],
  ] as const) {
    expect(schema.safeParse({ ...input, isDefault: "true" }).success).toBe(false);
    expect(schema.parse(input)).not.toHaveProperty("isDefault");
    for (const isDefault of [true, false])
      expect(schema.parse({ ...input, isDefault })).toMatchObject({ isDefault });
  }
});
