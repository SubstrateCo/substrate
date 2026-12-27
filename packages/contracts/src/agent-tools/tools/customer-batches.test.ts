import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { expect, test } from "bun:test";

const requestId = crypto.randomUUID();
const recordId = crypto.randomUUID();
const updates = [
  [companyTools.update_companies, { summary: "Renewal" }],
  [contactTools.update_contacts, { notes: "Renewal" }],
] as const;

test("customer updates require distinct record IDs and strict change objects", () => {
  for (const [tool, changes] of updates) {
    const update = { recordId, changes };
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
  for (const tool of [companyTools.create_companies, contactTools.create_contacts])
    expect(tool.creates.field).toBe("records[].recordId");
});
