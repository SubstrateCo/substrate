import { flagWrite } from "./feature-flags";
import { expect, test } from "bun:test";

test.each(["create", "update"] as const)(
  "a flag %s cannot rename its path key or supply actor authority",
  (action) => {
    const input = flagWrite.parse({
      expectedUserId: "operator",
      reason: "Rename",
      change: { action, name: "Pilot", description: "", defaultEnabled: false },
    });
    expect(
      flagWrite.safeParse({
        ...input,
        change: { ...input.change, key: "different.key" },
      }).success,
    ).toBe(false);
    expect(flagWrite.safeParse({ ...input, operatorUserId: "forged" }).success).toBe(false);
  },
);
