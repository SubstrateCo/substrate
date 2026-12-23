import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { expect, test } from "bun:test";

test("customer lists use query, retain paging and reject the old search input", () => {
  for (const tool of [
    companyTools.list_companies,
    contactTools.list_contacts,
    contactTools.list_interactions,
  ]) {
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

test("interaction history uses recordId without changing workspace search filters", () => {
  const recordId = crypto.randomUUID();
  expect(contactTools.list_interactions.input.parse({ recordId, linkedOnly: true })).toMatchObject({
    recordId,
    linkedOnly: true,
    limit: 50,
  });
  expect(contactTools.list_interactions.input.safeParse({ entityId: recordId }).success).toBe(
    false,
  );
  expect(contactTools.list_interactions.input.safeParse({ query: "  " }).success).toBe(false);
  for (const filter of [{ query: "renewal" }, { origin: "manual" }, { kind: "call" }])
    expect(contactTools.list_interactions.input.safeParse({ recordId, ...filter }).success).toBe(
      false,
    );
  expect(contactTools.list_interactions.input.safeParse({ linkedOnly: true }).success).toBe(false);
  expect(
    contactTools.list_interactions.input.parse({
      query: "renewal",
      contactEntityId: recordId,
      kind: "call",
      origin: "manual",
      from: "2026-11-01T00:00:00Z",
      until: "2026-12-01T00:00:00Z",
    }),
  ).toMatchObject({ query: "renewal", contactEntityId: recordId, kind: "call", origin: "manual" });
  expect(
    contactTools.list_interactions.input.safeParse({
      query: "renewal",
      from: "2026-11-01T00:00:00Z",
    }).success,
  ).toBe(false);
});
