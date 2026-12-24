import { companyFields, companyWrite } from "./input.ts";
import { expect, test } from "bun:test";

test("company commands preserve omission and explicit clears until the writer applies defaults", () => {
  const create = { action: "createCompany", organizationId: "org", name: "Customer" } as const;
  expect(companyWrite.parse(create)).toEqual(create);
  expect(companyWrite.parse({ ...create, website: null })).toEqual({ ...create, website: null });
  expect(companyFields.parse(create)).toEqual({
    name: create.name,
    website: null,
    domain: null,
    summary: "",
  });
  const update = {
    action: "updateCompany" as const,
    organizationId: "org",
    entityId: crypto.randomUUID(),
  };
  for (const patch of [{ name: "Rename" }, { summary: "" }, { website: null, domain: null }])
    expect(companyWrite.parse({ ...update, ...patch })).toEqual({ ...update, ...patch });
  for (const patch of [{}, { name: " " }, { summary: null }, { name: "Rename", archived: true }])
    expect(companyWrite.safeParse({ ...update, ...patch }).success).toBe(false);
});
