import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, dmToolsFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { entityActivity } from "../../activity/schema";
import { messageEntityReferences } from "../../context/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { z, ZodError } from "zod";

const f = setupDatabase();

async function tools() {
  const fixture = await dmToolsFixture(f);
  const contact = async (displayName: string) =>
    String(
      (
        await fixture.call("create_contacts", {
          requestId: crypto.randomUUID(),
          records: [{ displayName }],
        })
      ).records[0]!.recordId,
    );
  const account = async (name: string) =>
    String(
      (
        await fixture.call("create_companies", {
          requestId: crypto.randomUUID(),
          records: [{ name }],
        })
      ).records[0]!.recordId,
    );
  return { ...fixture, contact, account };
}

const contactDetails = z.object({
  identifiers: z.array(z.object({ id: z.string(), value: z.string() })),
  urls: z.array(z.object({ url: z.string() })),
  addresses: z.array(z.object({ city: z.string().nullable() })),
});

test("contact details are added, updated and removed, and contacts are found by email", async () => {
  const { call, contact } = await tools();
  const ada = await contact("Ada Park");
  const change = async (input: WorkspaceApiRequest["input"]) =>
    contactDetails.parse(
      (
        await call("update_contacts", {
          requestId: crypto.randomUUID(),
          updates: [{ recordId: ada, changes: { details: [input] } }],
        })
      ).records[0]!.detail.record,
    );
  await change({ action: "addIdentifier", type: "email", value: "ada@northwind.test" });
  await change({ action: "addUrl", url: "https://northwind.test/ada" });
  const withAddress = await change({ action: "addAddress", city: "Lisbon", countryCode: "PT" });
  expect(withAddress.identifiers.map((row) => row.value)).toEqual(["ada@northwind.test"]);
  expect(withAddress.urls.map((row) => row.url)).toEqual(["https://northwind.test/ada"]);
  expect(withAddress.addresses.map((row) => row.city)).toEqual(["Lisbon"]);

  expect(await call("list_contacts", { email: "ada@northwind.test" })).toEqual({
    items: [{ contact: { entityId: ada, displayName: "Ada Park" } }],
    nextCursor: null,
  });
  expect((await call("list_contacts", { email: "x@y.test" })).items).toEqual([]);

  const [email] = withAddress.identifiers;
  const updated = await change({
    action: "updateIdentifier",
    id: email!.id,
    type: "email",
    value: "ada@contoso.test",
  });
  expect(updated.identifiers.map((row) => row.value)).toEqual(["ada@contoso.test"]);
  const removed = await change({ action: "removeIdentifier", id: email!.id });
  expect(removed.identifiers).toEqual([]);
  expect(
    await rejection(
      call("update_contacts", {
        updates: [
          { recordId: ada, changes: { details: [{ action: "addUrl", url: "https://x.test" }] } },
        ],
      }),
    ),
  ).toBeInstanceOf(ZodError);
});

test("affiliations link a contact to a company and show on both records", async () => {
  const { call, contact, account } = await tools();
  const ada = await contact("Ada Park");
  const northwind = await account("Northwind");
  const input = {
    companyEntityId: northwind,
    title: "Head of Ops",
    isPrimary: true,
  };
  const linked = await call("update_contacts", {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: ada, changes: { affiliations: [{ action: "setAffiliation", ...input }] } },
    ],
  });
  expect(linked.records[0]!.detail.record.affiliations).toMatchObject([
    { affiliation: { title: "Head of Ops", isPrimary: true }, company: { entityId: northwind } },
  ]);
  expect(
    detail("company", await call("get_records", { recordId: northwind })).record.contacts,
  ).toMatchObject([{ contact: { entityId: ada } }]);
  const unlinked = await call("update_contacts", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: ada,
        changes: { affiliations: [{ action: "removeAffiliation", companyEntityId: northwind }] },
      },
    ],
  });
  expect(unlinked.records[0]!.detail.record.affiliations).toEqual([]);

  // Companies are shared with every member, but never across organizations.
  const hidden = await f
    .forActor(f.outsider, f.orgB)
    .companies.createCompany({ name: "Outside company" });
  expect(
    await rejection(
      call("update_contacts", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: ada,
            changes: {
              affiliations: [{ action: "setAffiliation", companyEntityId: hidden.entityId }],
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("companies and contacts are searched by query and record creation activity", async () => {
  const { call, contact, account } = await tools();
  const ada = await contact("Ada Park");
  await contact("Ben Ode");
  const northwind = await account("Northwind");
  await account("Unrelated");
  const companies = await call("list_companies", { query: "north" });
  expect(companies.items.map((row) => row.entityId)).toEqual([northwind]);
  const contacts = await call("list_contacts", { query: "ada" });
  expect(contacts.items.map((row) => row.contact.entityId)).toEqual([ada]);
  expect(detail("contact", await call("get_records", { recordId: ada })).record).toMatchObject({
    profile: { displayName: "Ada Park" },
    archivedAt: null,
  });
  expect(
    (await call("list_activity", { recordId: ada })).items.map((item) => item.action),
  ).toContain("created");
  expect(
    (await call("list_activity", { recordId: northwind })).items.map((item) => item.action),
  ).toContain("created");
});

test("a record's open follow-ups are listed by their source record", async () => {
  const { call, account } = await tools();
  const northwind = await account("Northwind");
  const project = await f.forActor(f.alice).projects.create({ name: "Sales" });
  const follow = await call("create_tasks", {
    requestId: crypto.randomUUID(),
    records: [
      {
        projectId: project.entityId,
        title: "Send renewal quote",
        dueDate: "2026-12-01",
        sourceRecordId: northwind,
      },
    ],
  });
  await call("create_tasks", {
    requestId: crypto.randomUUID(),
    records: [{ projectId: project.entityId, title: "Unrelated" }],
  });
  const open = () =>
    call("list_tasks", {
      sourceRecordId: northwind,
      statuses: ["not_started", "in_progress", "in_review"],
    });
  expect((await open()).items).toMatchObject([
    { id: follow.records[0]!.recordId, title: "Send renewal quote", dueDate: "2026-12-01" },
  ]);
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: follow.records[0]!.recordId, changes: { status: "completed" } }],
  });
  expect((await open()).items).toEqual([]);
});

test("archived records refuse new affiliations", async () => {
  const { call, contact, account } = await tools();
  const ada = await contact("Ada Park");
  const northwind = await account("Northwind");
  await f.forActor(f.alice).companies.archiveCompany(northwind, true);
  expect(
    await rejection(
      call("update_contacts", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: ada,
            changes: { affiliations: [{ action: "setAffiliation", companyEntityId: northwind }] },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("archive_records archives and restores companies and contacts, and refuses other types", async () => {
  const { call, contact, account } = await tools();
  const northwind = await account("Northwind");
  const ada = await contact("Ada Park");
  const archive = (recordId: string, archived: boolean) =>
    call("archive_records", { requestId: crypto.randomUUID(), recordIds: [recordId], archived });
  const archived = async (recordId: string) => (await call("get_records", { recordId })).archived;
  expect(await archive(northwind, true)).toEqual({
    recordIds: [northwind],
    archived: true,
  });
  expect(await archived(northwind)).toBe(true);
  expect(await archive(northwind, false)).toEqual({
    recordIds: [northwind],
    archived: false,
  });
  expect(await archived(northwind)).toBe(false);
  expect(await archive(ada, true)).toEqual({ recordIds: [ada], archived: true });
  expect(await archived(ada)).toBe(true);
  expect(
    detail("contact", await call("get_records", { recordId: ada })).record.archivedAt,
  ).not.toBeNull();
  expect((await call("list_contacts", { query: "Ada" })).items).toEqual([]);
  expect(await archive(ada, false)).toEqual({ recordIds: [ada], archived: false });
  expect(
    detail("contact", await call("get_records", { recordId: ada })).record.archivedAt,
  ).toBeNull();
  expect((await call("list_contacts", { query: "Ada" })).items).toHaveLength(1);
  const folder = await call("create_folders", {
    requestId: crypto.randomUUID(),
    name: "Archive check",
  });
  const refused = await rejection(archive(folder.records[0]!.recordId, true));
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toStartWith("archive_records does not work for a file_folder.");
});

test("an approved stored company write runs as the agent", async () => {
  const { dm, owner, propose, agent } = await tools();
  const proposalId = await propose(
    "create_companies",
    { requestId: crypto.randomUUID(), records: [{ name: "Northwind" }] },
    dmTurn(dm.id, "unattended"),
  );
  expect(await f.forActor(f.alice).companies.listCompanies()).toEqual([]);
  const { outcome } = (await (await ownerAgentWork(f.db, owner)).approveProposal(proposalId))
    .result;
  const [created] = await f.forActor(f.alice).companies.listCompanies();
  expect(created).toMatchObject({ name: "Northwind" });
  expect(outcome).toMatchObject({
    status: "executed",
    receipt: { kind: "record", entityType: "company", entityId: created!.entityId },
    result: {
      records: [
        { recordId: created!.entityId, detail: { record: { entityId: created!.entityId } } },
      ],
    },
  });
  const [activity] = await f.db
    .select({ actor: entityActivity.actorEntityId })
    .from(entityActivity)
    .where(eq(entityActivity.entityId, created!.entityId));
  expect(activity).toEqual({ actor: agent.actorId });
});

test("a contact phone number without a country is refused, and one with a country is normalized", async () => {
  const { call, contact } = await tools();
  const contactEntityId = await contact("Elena");
  const add = (fields: { value: string; countryCode?: string }) =>
    call("update_contacts", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: contactEntityId,
          changes: { details: [{ action: "addIdentifier", type: "phone", ...fields }] },
        },
      ],
    });
  const error = await rejection(add({ value: "415-555-0199" }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("no country");
  const added = await add({ value: "415-555-0199", countryCode: "US" });
  expect(added.records[0]!.detail.record.identifiers).toMatchObject([
    { normalizedValue: "+14155550199" },
  ]);
});

test("a contact detail change that misses a field of its action names that field", async () => {
  const { call, contact } = await tools();
  const error = await rejection(
    call("update_contacts", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: await contact("Elena"),
          changes: { details: [{ action: "addIdentifier", type: "email" }] },
        },
      ],
    }),
  );
  expect(error).toBeInstanceOf(ZodError);
  expect(error.message).toContain('"value"');
});

test("a contact created from a message keeps its source, email and company and replays idempotently", async () => {
  const { alice, call, account } = await tools();
  const channel = await alice.createConversation({ kind: "channel", name: "sales" });
  const lead = await alice.sendMessage(
    channel.id,
    "New lead: Jordan Ames, jordan@pinecrest.example",
  );
  const companyEntityId = await account("Pinecrest Clinics");
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        sourceMessageId: lead.id,
        associate: true,
        displayName: "Jordan Ames",
        email: "jordan@pinecrest.example",
        companyEntityId,
        title: "Director of Operations",
      },
    ],
  };
  const created = await call("create_contacts", input);
  expect(created.records[0]!.detail.record).toMatchObject({
    profile: { displayName: "Jordan Ames" },
    identifiers: [{ type: "email", value: "jordan@pinecrest.example" }],
    affiliations: [{ affiliation: { companyEntityId, title: "Director of Operations" } }],
  });
  const references = await f.db
    .select({
      entityId: messageEntityReferences.entityId,
      purpose: messageEntityReferences.purpose,
    })
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.messageId, lead.id));
  expect(references.map((row) => row.purpose).sort()).toEqual(["association", "source"]);
  expect(references.every((row) => row.entityId === created.records[0]!.recordId)).toBe(true);
  expect(await call("create_contacts", input)).toEqual(created);
  expect((await call("list_contacts", { query: "Jordan" })).items).toHaveLength(1);
});
