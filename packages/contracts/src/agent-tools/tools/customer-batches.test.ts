import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { expect, test } from "bun:test";

const requestId = crypto.randomUUID();
const recordId = crypto.randomUUID();
const creates = [
  [companyTools.create_companies, { name: "Northwind" }],
  [contactTools.create_contacts, { displayName: "Ada" }],
] as const;
const updates = [
  [companyTools.update_companies, { summary: "Renewal" }],
  [contactTools.update_contacts, { notes: "Renewal" }],
] as const;

test("customer creates require one batch request and refuse per-record request IDs", () => {
  for (const [tool, record] of creates) {
    expect(tool.input.safeParse({ requestId, records: [record] }).success).toBe(true);
    expect(tool.input.safeParse({ requestId, ...record }).success).toBe(false);
    expect(tool.input.safeParse({ records: [record] }).success).toBe(false);
    expect(tool.input.safeParse({ requestId, records: [{ ...record, requestId }] }).success).toBe(
      false,
    );
    expect(tool.input.safeParse({ requestId, records: [] }).success).toBe(false);
    expect(tool.input.safeParse({ requestId, records: Array(100).fill(record) }).success).toBe(
      true,
    );
    expect(tool.input.safeParse({ requestId, records: Array(101).fill(record) }).success).toBe(
      false,
    );
  }
});

test("customer updates require distinct record IDs and strict change objects", () => {
  for (const [tool, changes] of updates) {
    const update = { recordId, changes };
    expect(tool.input.safeParse({ requestId, updates: [update] }).success).toBe(true);
    expect(tool.input.safeParse({ requestId, updates: [] }).success).toBe(false);
    expect(tool.input.safeParse({ requestId, updates: [{ recordId, changes: {} }] }).success).toBe(
      false,
    );
    expect(tool.input.safeParse({ requestId, updates: [update, update] }).success).toBe(false);
    expect(
      tool.input.safeParse({
        requestId,
        updates: Array.from({ length: 100 }, () => ({ recordId: crypto.randomUUID(), changes })),
      }).success,
    ).toBe(true);
    expect(
      tool.input.safeParse({
        requestId,
        updates: Array.from({ length: 101 }, () => ({ recordId: crypto.randomUUID(), changes })),
      }).success,
    ).toBe(false);
    for (const extra of [{ entityId: recordId }, { requestId }, { unknown: "field" }]) {
      expect(
        tool.input.safeParse({
          requestId,
          updates: [{ recordId, changes: { ...changes, ...extra } }],
        }).success,
      ).toBe(false);
    }
  }
});

test("customer batches name nested records for authorization and replay", () => {
  expect(companyTools.create_companies.targets).toEqual([
    { field: "records[].sourceMessageId", access: "message" },
  ]);
  expect(contactTools.create_contacts.targets).toEqual([
    { field: "records[].companyEntityId", access: "edit", type: "company", replay: false },
    { field: "records[].sourceMessageId", access: "message" },
  ]);
  expect(companyTools.update_companies.targets).toEqual([
    { field: "updates[].recordId", access: "edit", type: "company" },
  ]);
  for (const [tool] of creates) expect(tool.creates.field).toBe("records[].recordId");
});

test("customer singular create and update tools are retired without aliases", () => {
  for (const name of ["create_company", "update_company"]) {
    expect(companyTools).not.toHaveProperty(name);
  }
  for (const name of [
    "create_contact",
    "update_contact",
    "list_interactions",
    "create_interactions",
    "update_interactions",
    "create_interaction",
    "update_interaction",
  ]) {
    expect(contactTools).not.toHaveProperty(name);
  }
});
