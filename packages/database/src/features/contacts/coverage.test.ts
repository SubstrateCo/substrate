import type { RealtimeHint } from "@substrate/contracts/realtime";

import { setupDatabase } from "../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

/**
 * The web keeps contact and company reads fresh while realtime is live
 * (`queries/realtime/stale-time.ts`). Every write below hints the readers of what it changes. The
 * core detail writes are reached only through hinting writes: `mutateContactDetail`, and calendar
 * completion right after `createContact` in one transaction. A new write method fails the first
 * tests until its hints are checked here.
 */
const contactReads = [
  "contactListPage",
  "findByIdentifier",
  "get",
  "getContact",
  "getDetail",
  "list",
  "listContacts",
];
/** Core writes that callers reach only inside a hinting write. */
const coreWrites = [
  "addAddress",
  "addIdentifier",
  "addUrl",
  "create",
  "removeAddress",
  "removeIdentifier",
  "removeUrl",
  "update",
  "updateAddress",
  "updateChanged",
  "updateIdentifier",
  "updateUrl",
];
const contactWrites = [
  "archive",
  "createContact",
  "mutateContactDetail",
  "removeAffiliation",
  "setAffiliation",
  "updateContact",
];
const companyReads = ["companyListPage", "getCompany", "listCompanies"];
const companyWrites = ["archiveCompany", "createCompany", "updateCompany"];

const f = setupDatabase();

beforeEach(async () => {
  await f.verifyEmails();
});

const aspectsOf = (hints: RealtimeHint[], entityId: string) =>
  new Set(
    hints.flatMap((hint) =>
      hint.domain === "records" && hint.entityId === entityId ? hint.aspects : [],
    ),
  );

test("every contact and company write is one whose hints are checked", async () => {
  const repos = await f.forSession("alice");
  const contacts = Object.keys(repos.contacts).filter((name) => !contactReads.includes(name));
  expect(contacts.sort()).toEqual([...coreWrites, ...contactWrites].sort());
  const companies = Object.keys(repos.companies).filter((name) => !companyReads.includes(name));
  expect(companies.sort()).toEqual(companyWrites);
});

test("each contact and company write hints the readers of what it changes", async () => {
  const { contacts, companies } = await f.forSession("alice");
  const created = await contacts.createContact({ displayName: "Ada" });
  const id = created.result.entityId;
  expect(aspectsOf(created.hints, id)).toContain("detail");
  const updated = await contacts.updateContact(id, { displayName: "Ada Lovelace" });
  expect(aspectsOf(updated.hints, id)).toContain("detail");
  const detail = await contacts.mutateContactDetail({
    action: "addIdentifier",
    organizationId: f.orgA,
    contactEntityId: id,
    type: "email",
    value: "ada@example.com",
  });
  expect(aspectsOf(detail.hints, id)).toContain("detail");
  const company = await companies.createCompany({ name: "Engines" });
  const companyId = company.result.entityId;
  expect(aspectsOf(company.hints, companyId)).toContain("detail");
  const renamed = await companies.updateCompany(companyId, {
    name: "Analytical Engines",
    website: null,
    domain: null,
    summary: "",
  });
  expect(aspectsOf(renamed.hints, companyId)).toContain("detail");
  // An affiliation shows on both records.
  const affiliated = await contacts.setAffiliation({
    contactEntityId: id,
    companyEntityId: companyId,
    title: "Founder",
    isPrimary: true,
  });
  expect(aspectsOf(affiliated.hints, id)).toContain("detail");
  expect(aspectsOf(affiliated.hints, companyId)).toContain("detail");
  const unaffiliated = await contacts.removeAffiliation(id, companyId);
  expect(aspectsOf(unaffiliated.hints, id)).toContain("detail");
  expect(aspectsOf(unaffiliated.hints, companyId)).toContain("detail");
  expect(aspectsOf((await contacts.archive(id, true)).hints, id)).toContain("detail");
  expect(aspectsOf((await companies.archiveCompany(companyId, true)).hints, companyId)).toContain(
    "detail",
  );
});
