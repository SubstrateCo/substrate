import { companyWrite } from "./input.ts";
import { expect, test } from "bun:test";

test("company updates require a descriptive change", () => {
  const update = {
    action: "updateCompany" as const,
    organizationId: "org",
    entityId: crypto.randomUUID(),
  };
  expect(companyWrite.safeParse({ ...update, name: "Rename" }).success).toBe(true);
  expect(companyWrite.safeParse(update).success).toBe(false);
});
