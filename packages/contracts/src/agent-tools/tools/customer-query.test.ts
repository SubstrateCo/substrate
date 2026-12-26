import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { expect, test } from "bun:test";

test("customer lists use query, retain paging and reject the old search input", () => {
  for (const tool of [companyTools.list_companies, contactTools.list_contacts]) {
    expect(tool.input.parse({ query: "  renewal  ", limit: 1, cursor: "next" })).toMatchObject({
      query: "renewal",
      limit: 1,
      cursor: "next",
    });
    expect(tool.input.safeParse({ search: "renewal" }).success).toBe(false);
    expect(tool.input.safeParse({ query: "x".repeat(201) }).success).toBe(false);
  }
});

test("contact and company discovery retain metadata and archive filters", () => {
  for (const tool of [companyTools.list_companies, contactTools.list_contacts]) {
    expect(tool.input.parse({ query: "", includeMetadata: true, archived: "all" })).toMatchObject({
      query: "",
      includeMetadata: true,
      archived: "all",
    });
  }
  expect(
    contactTools.list_contacts.input.parse({ email: "ada@example.test", includeMetadata: true }),
  ).toMatchObject({ email: "ada@example.test", includeMetadata: true });
  expect(
    contactTools.list_contacts.input.parse({ phone: "2025550100", countryCode: "US" }),
  ).toMatchObject({ phone: "2025550100", countryCode: "US" });
});
