import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { entities } from "../../../schema";
import { detail, dmToolsFixture } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { executeExternalTool } from "../../external-assistants/execution/execution";
import { externalAssistant } from "../../external-assistants/inbox/test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("contact updates compose ordered details and affiliations, return their IDs, and replay without new activity", async () => {
  const { call } = await dmToolsFixture(f);
  const companies = await call("create_companies", {
    requestId: crypto.randomUUID(),
    records: [{ name: "First company" }, { name: "Second company" }],
  });
  const firstCompany = companies.records[0]!.recordId;
  const secondCompany = companies.records[1]!.recordId;
  const created = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [
      { displayName: "Ada", notes: "Keep", email: "ada@old.test", companyEntityId: firstCompany },
      { displayName: "Ben", notes: "Also keep" },
    ],
  });
  const ada = created.records[0]!.recordId;
  const ben = created.records[1]!.recordId;
  const seeded = await call("update_contacts", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: ada,
        changes: {
          details: [
            { action: "addAddress", city: "Lisbon", countryCode: "PT" },
            { action: "addUrl", url: "https://old.test" },
          ],
        },
      },
    ],
  });
  const seed = seeded.records[0]!.detail.record;
  const emailId = seed.identifiers![0]!.id;
  const addressId = seed.addresses![0]!.id;
  const urlId = seed.urls![0]!.id;
  const input: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: ada,
        changes: {
          displayName: "Ada Park",
          details: [
            { action: "updateIdentifier", id: emailId, type: "email", value: "ada@new.test" },
            { action: "addIdentifier", type: "phone", value: "415-555-0199", countryCode: "US" },
            { action: "updateAddress", id: addressId, city: "Porto", countryCode: "PT" },
            { action: "updateUrl", id: urlId, url: "https://new.test" },
            { action: "addAddress", city: "London", countryCode: "GB" },
            { action: "addUrl", url: "https://second.test" },
          ],
          affiliations: [
            { action: "removeAffiliation", companyEntityId: firstCompany },
            { action: "setAffiliation", companyEntityId: secondCompany, title: "Engineer" },
            {
              action: "setAffiliation",
              companyEntityId: secondCompany,
              title: "Lead",
              isPrimary: true,
            },
          ],
        },
      },
      {
        recordId: ben,
        changes: {
          details: [{ action: "addIdentifier", type: "email", value: "ben@new.test" }],
          affiliations: [{ action: "setAffiliation", companyEntityId: firstCompany }],
        },
      },
    ],
  };
  const updated = await call("update_contacts", input);
  expect(updated.records.map((record) => record.recordId)).toEqual([ada, ben]);
  expect(updated.records[0]!.detail.record).toMatchObject({
    entityId: ada,
    displayName: "Ada Park",
    notes: "Keep",
    affiliations: [
      { affiliation: { companyEntityId: secondCompany, title: "Lead", isPrimary: true } },
    ],
  });
  const adaRecord = updated.records[0]!.detail.record;
  expect(adaRecord.identifiers).toHaveLength(2);
  expect(adaRecord.identifiers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: emailId, value: "ada@new.test" }),
      expect.objectContaining({ type: "phone", normalizedValue: "+14155550199" }),
    ]),
  );
  expect(adaRecord.addresses).toHaveLength(2);
  expect(adaRecord.addresses).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: addressId, city: "Porto" }),
      expect.objectContaining({ city: "London" }),
    ]),
  );
  expect(adaRecord.urls).toHaveLength(2);
  expect(adaRecord.urls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: urlId, url: "https://new.test" }),
      expect.objectContaining({ url: "https://second.test" }),
    ]),
  );
  expect(updated.records[1]!.detail.record).toMatchObject({
    displayName: "Ben",
    notes: "Also keep",
    identifiers: [{ value: "ben@new.test" }],
    affiliations: [{ affiliation: { companyEntityId: firstCompany } }],
  });
  const watched = [ada, ben, firstCompany, secondCompany];
  const activity = await Promise.all(
    watched.map((recordId) => call("list_activity", { recordId })),
  );
  expect(await call("update_contacts", input)).toEqual(updated);
  expect(await Promise.all(watched.map((recordId) => call("list_activity", { recordId })))).toEqual(
    activity,
  );
  const removed = await call("update_contacts", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: ada,
        changes: {
          details: [
            { action: "removeIdentifier", id: emailId },
            { action: "removeAddress", id: addressId },
            { action: "removeUrl", id: urlId },
          ],
          affiliations: [{ action: "removeAffiliation", companyEntityId: secondCompany }],
        },
      },
    ],
  });
  expect(removed.records[0]!.detail.record).toMatchObject({
    notes: "Keep",
    identifiers: [{ type: "phone" }],
    addresses: [{ city: "London" }],
    urls: [{ url: "https://second.test" }],
    affiliations: [],
  });
  expect(detail("contact", await call("get_records", { recordId: ada })).record).toMatchObject({
    profile: { displayName: "Ada Park", notes: "Keep" },
    identifiers: removed.records[0]!.detail.record.identifiers,
    addresses: removed.records[0]!.detail.record.addresses,
    urls: removed.records[0]!.detail.record.urls,
    affiliations: [],
  });
});

test("a later invalid nested phone rolls back earlier scalar, detail, affiliation and activity writes", async () => {
  const { call } = await dmToolsFixture(f);
  const company = await call("create_companies", {
    requestId: crypto.randomUUID(),
    records: [{ name: "Company" }],
  });
  const companyEntityId = company.records[0]!.recordId;
  const created = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "First", notes: "Keep" }, { displayName: "Second" }],
  });
  const ids = created.records.map((record) => record.recordId);
  const before = await Promise.all(ids.map((recordId) => call("get_records", { recordId })));
  const activity = await Promise.all(
    [...ids, companyEntityId].map((recordId) => call("list_activity", { recordId })),
  );
  const first = {
    recordId: ids[0]!,
    changes: {
      notes: "Must roll back",
      details: [{ action: "addIdentifier", type: "email", value: "first@example.test" }],
      affiliations: [{ action: "setAffiliation", companyEntityId }],
    },
  };
  const input: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    updates: [
      first,
      {
        recordId: ids[1]!,
        changes: {
          details: [{ action: "addIdentifier", type: "phone", value: "415-555-0199" }],
        },
      },
    ],
  };
  const error = await rejection(call("update_contacts", input));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("no country");
  expect(await Promise.all(ids.map((recordId) => call("get_records", { recordId })))).toEqual(
    before,
  );
  expect(
    await Promise.all(
      [...ids, companyEntityId].map((recordId) => call("list_activity", { recordId })),
    ),
  ).toEqual(activity);
  const valid: WorkspaceApiRequest["input"] = {
    ...input,
    updates: [
      first,
      {
        recordId: ids[1]!,
        changes: {
          details: [
            { action: "addIdentifier", type: "phone", value: "415-555-0199", countryCode: "US" },
          ],
        },
      },
    ],
  };
  const updated = await call("update_contacts", valid);
  expect(updated.records[0]!.detail.record).toMatchObject({
    notes: "Must roll back",
    identifiers: [{ value: "first@example.test" }],
    affiliations: [{ affiliation: { companyEntityId } }],
  });
  expect(updated.records[1]!.detail.record.identifiers).toMatchObject([
    { normalizedValue: "+14155550199" },
  ]);
  expect(await call("update_contacts", valid)).toEqual(updated);
});

test("nested affiliations preserve company scope and archive checks without partial contact writes", async () => {
  const { call } = await dmToolsFixture(f);
  const created = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Contact", notes: "Keep" }],
  });
  const recordId = created.records[0]!.recordId;
  const before = await call("get_records", { recordId });
  const foreign = await f.forActor(f.outsider, f.orgB).companies.createCompany({ name: "Foreign" });
  for (const action of ["setAffiliation", "removeAffiliation"]) {
    expect(
      await rejection(
        call("update_contacts", {
          requestId: crypto.randomUUID(),
          updates: [
            {
              recordId,
              changes: {
                notes: "Must roll back",
                details: [{ action: "addUrl", url: "https://example.test" }],
                affiliations: [{ action, companyEntityId: foreign.entityId }],
              },
            },
          ],
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Archived" });
  await f.forActor(f.alice).companies.archiveCompany(company.entityId, true);
  expect(
    await rejection(
      call("update_contacts", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId,
            changes: {
              notes: "Must roll back",
              details: [{ action: "addUrl", url: "https://example.test" }],
              affiliations: [{ action: "setAffiliation", companyEntityId: company.entityId }],
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await call("get_records", { recordId })).toEqual(before);
});

test("nested update replay rechecks companies shown by existing affiliations, not only named targets", async () => {
  const { call } = await dmToolsFixture(f);
  const company = await call("create_companies", {
    requestId: crypto.randomUUID(),
    records: [{ name: "Company" }],
  });
  const companyEntityId = company.records[0]!.recordId;
  const contact = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Contact", companyEntityId }],
  });
  const recordId = contact.records[0]!.recordId;
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId, changes: { details: [{ action: "addUrl", url: "https://example.test" }] } },
    ],
  };
  const updated = await call("update_contacts", input);
  expect(updated.records[0]!.detail.record.affiliations).toMatchObject([
    { company: { entityId: companyEntityId } },
  ]);
  expect(await call("update_contacts", input)).toEqual(updated);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, companyEntityId));
  expect(await rejection(call("update_contacts", input))).toBeInstanceOf(AccessDeniedError);
});
test("affiliation-only updates preserve removal from archived contacts and companies", async () => {
  const { call } = await dmToolsFixture(f);
  const company = await call("create_companies", {
    requestId: crypto.randomUUID(),
    records: [{ name: "Company" }],
  });
  const companyEntityId = company.records[0]!.recordId;
  const contact = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Contact", companyEntityId }],
  });
  const recordId = contact.records[0]!.recordId;
  await call("archive_records", {
    requestId: crypto.randomUUID(),
    recordIds: [recordId, companyEntityId],
    archived: true,
  });
  const removed = await call("update_contacts", {
    requestId: crypto.randomUUID(),
    recordIds: [recordId],
    changes: { affiliations: [{ action: "removeAffiliation", companyEntityId }] },
  });
  expect(removed.records[0]!.detail.record).toMatchObject({
    entityId: recordId,
    displayName: "Contact",
    affiliations: [],
  });
  expect(removed.records[0]!.detail.record.archivedAt).not.toBeNull();
});

test("external assistants use common company and contact changes with nested details and replay", async () => {
  const assistant = await externalAssistant(f);
  const call = async (name: string, input: WorkspaceApiRequest["input"]) =>
    (
      await executeExternalTool(
        f.db,
        assistant.identity,
        { name, input },
        { serverUrl: "https://api.example.test" },
      )
    ).result;
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Company" });
  const contacts = await Promise.all(
    ["First", "Second"].map((displayName) =>
      f.forActor(f.alice).contacts.createContact({ displayName, notes: "Keep" }),
    ),
  );
  const changedCompany = mcpTools.update_companies.output.parse(
    await call("update_companies", {
      requestId: crypto.randomUUID(),
      recordIds: [company.entityId],
      changes: { summary: "Known summary" },
    }),
  );
  expect(changedCompany.records[0]!.detail.record).toMatchObject({
    name: "Company",
    summary: "Known summary",
  });
  const recordIds = contacts.map((contact) => contact.entityId);
  const input: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    recordIds,
    changes: {
      details: [
        { action: "addUrl", url: "https://example.test" },
        { action: "addAddress", city: "Porto" },
      ],
      affiliations: [{ action: "setAffiliation", companyEntityId: company.entityId }],
    },
  };
  const updated = mcpTools.update_contacts.output.parse(await call("update_contacts", input));
  expect(updated.records.map((record) => record.recordId)).toEqual(recordIds);
  for (const { detail: result } of updated.records)
    expect(result.record).toMatchObject({
      notes: "Keep",
      urls: [{ url: "https://example.test" }],
      addresses: [{ city: "Porto" }],
      affiliations: [{ affiliation: { companyEntityId: company.entityId } }],
    });
  expect(await call("update_contacts", input)).toEqual(updated);
});
