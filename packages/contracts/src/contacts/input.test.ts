import { companyFields, companyWrite } from "./input.ts";
import { expect, test } from "bun:test";

test("company commands preserve omission and explicit clears until the writer applies defaults", () => {
  const create = { action: "createCompany", organizationId: "org", name: "Customer" } as const;
  const command = companyWrite.parse(create);
  expect(command).not.toHaveProperty("website");
  expect(companyFields.parse(command).website).toBeNull();
  const update = {
    action: "updateCompany" as const,
    organizationId: "org",
    entityId: crypto.randomUUID(),
  };
  expect(companyWrite.parse({ ...update, website: null })).toHaveProperty("website", null);
  for (const patch of [{}, { name: " " }, { summary: null }, { name: "Rename", archived: true }])
    expect(companyWrite.safeParse({ ...update, ...patch }).success).toBe(false);
});
