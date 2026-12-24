import { companyWrite } from "./input.ts";
import { expect, test } from "bun:test";

test("only company creation supplies defaults; updates preserve omission and explicit clears", () => {
  const create = { action: "createCompany", organizationId: "org", name: "Customer" } as const;
  expect(companyWrite.parse(create)).toEqual({
    ...create,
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
