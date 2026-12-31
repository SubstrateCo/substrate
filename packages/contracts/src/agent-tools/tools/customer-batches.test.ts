import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { expect, test } from "bun:test";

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
