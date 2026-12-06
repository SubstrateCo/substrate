import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { member } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { entityActivity } from "../../activity/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { z, ZodError } from "zod";

const f = setupDatabase();

async function tools() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const call = <K extends Parameters<typeof fixture.call>[0]>(
    tool: K,
    input: Parameters<typeof fixture.call>[1],
  ) => fixture.call(tool, input, turn);
  const contact = async (displayName: string) =>
    String(
      (await call("create_contact", { requestId: crypto.randomUUID(), displayName })).record
        .entityId,
    );
  const account = async (name: string) =>
    String(
      (await call("create_company", { requestId: crypto.randomUUID(), name })).record.entityId,
    );
  const interaction = async (contactEntityId: string, summary: string, occurredAt: string) =>
    String(
      (
        await call("create_interaction", {
          requestId: crypto.randomUUID(),
          participants: [contactEntityId],
          kind: "call",
          occurredAt,
          summary,
        })
      ).record.entityId,
    );
  return { ...fixture, call, contact, account, interaction, turn };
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
        await call("change_contact_detail", {
          requestId: crypto.randomUUID(),
          contactEntityId: ada,
          ...input,
        })
      ).record,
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
      call("change_contact_detail", {
        contactEntityId: ada,
        action: "addUrl",
        url: "https://x.test",
      }),
    ),
  ).toBeInstanceOf(ZodError);
});

test("affiliations link a contact to a company and show on both records", async () => {
  const { call, contact, account } = await tools();
  const ada = await contact("Ada Park");
  const northwind = await account("Northwind");
  const input = {
    requestId: crypto.randomUUID(),
    contactEntityId: ada,
    companyEntityId: northwind,
    title: "Head of Ops",
    isPrimary: true,
  };
  const linked = await call("set_contact_affiliation", input);
  expect(linked.record.affiliations).toMatchObject([
    { affiliation: { title: "Head of Ops", isPrimary: true }, company: { entityId: northwind } },
  ]);
  expect(
    detail("company", await call("get_record", { recordId: northwind })).record.contacts,
  ).toMatchObject([{ contact: { entityId: ada } }]);
  const unlinked = await call("remove_contact_affiliation", {
    requestId: crypto.randomUUID(),
    contactEntityId: ada,
    companyEntityId: northwind,
  });
  expect(unlinked.record.affiliations).toEqual([]);

  // Companies are shared with every member, but never across organizations.
  const hidden = await f
    .forActor(f.outsider, f.orgB)
    .companies.createCompany({ name: "Outside company" });
  expect(
    await rejection(
      call("set_contact_affiliation", {
        ...input,
        requestId: crypto.randomUUID(),
        companyEntityId: hidden.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("interactions are read by company, searched by period and words, read and corrected", async () => {
  const { call, contact, account, interaction } = await tools();
  const ada = await contact("Ada Park");
  const ben = await contact("Ben Ode");
  const northwind = await account("Northwind");
  await call("set_contact_affiliation", {
    requestId: crypto.randomUUID(),
    contactEntityId: ada,
    companyEntityId: northwind,
  });
  const intro = await interaction(ada, "Intro call about renewal", "2026-11-02T10:00:00Z");
  const other = await interaction(ben, "Pricing question", "2026-11-03T10:00:00Z");
  await interaction(ada, "Kickoff", "2026-09-01T10:00:00Z");

  const accountHistory = await call("list_interactions", { entityId: northwind });
  expect(accountHistory.items.map((row) => row.summary)).toEqual([
    "Intro call about renewal",
    "Kickoff",
  ]);
  expect(
    (await call("list_interactions", { entityId: northwind, linkedOnly: true })).items,
  ).toEqual([]);

  const ids = async (input: WorkspaceApiRequest["input"]) =>
    (await call("list_interactions", input)).items.map((row) => row.entityId);
  const november = { from: "2026-11-01T00:00:00Z", until: "2026-12-01T00:00:00Z" };
  expect(await ids(november)).toEqual([other, intro]);
  expect(await ids({ ...november, search: "renewal" })).toEqual([intro]);
  expect(await ids({ ...november, companyEntityId: northwind })).toEqual([intro]);
  expect((await ids({ search: "Kickoff" })).length).toBe(1);
  expect(await rejection(call("list_interactions", { from: november.from }))).toBeInstanceOf(
    ZodError,
  );
  expect(
    await rejection(
      call("list_interactions", { from: "2026-09-01T00:00:00Z", until: november.until }),
    ),
  ).toBeInstanceOf(ZodError);

  expect(
    detail("contact_interaction", await call("get_record", { recordId: intro })),
  ).toMatchObject({
    interaction: {
      entityId: intro,
      participants: [{ name: "Ada Park", role: "participant" }],
      summary: "Intro call about renewal",
    },
  });
  const corrected = await call("update_interaction", {
    requestId: crypto.randomUUID(),
    entityId: intro,
    summary: "Intro call about the renewal date",
  });
  expect(corrected.record).toMatchObject({
    entityId: intro,
    summary: "Intro call about the renewal date",
    kind: "call",
  });
});

test("a record's open follow-ups are listed by their source record", async () => {
  const { call, account } = await tools();
  const northwind = await account("Northwind");
  const project = await f.forActor(f.alice).projects.create({ name: "Sales" });
  const follow = await call("create_task", {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Send renewal quote",
    dueDate: "2026-12-01",
    sourceRecordId: northwind,
  });
  await call("create_task", {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Unrelated",
  });
  const open = () =>
    call("list_tasks", {
      sourceRecordId: northwind,
      statuses: ["not_started", "in_progress", "in_review"],
    });
  expect((await open()).items).toMatchObject([
    { id: follow.id, title: "Send renewal quote", dueDate: "2026-12-01" },
  ]);
  await call("update_task", {
    requestId: crypto.randomUUID(),
    taskId: follow.id,
    changes: { status: "completed" },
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
      call("set_contact_affiliation", {
        requestId: crypto.randomUUID(),
        contactEntityId: ada,
        companyEntityId: northwind,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("archive_record archives and restores companies and contacts, and refuses other types", async () => {
  const { call, contact, account, interaction } = await tools();
  const northwind = await account("Northwind");
  const ada = await contact("Ada Park");
  const archive = (recordId: string, archived: boolean) =>
    call("archive_record", { requestId: crypto.randomUUID(), recordId, archived });
  const archived = async (recordId: string) => (await call("get_record", { recordId })).archived;
  expect(await archive(northwind, true)).toEqual({
    recordId: northwind,
    type: "company",
    archived: true,
  });
  expect(await archived(northwind)).toBe(true);
  expect(await archive(northwind, false)).toEqual({
    recordId: northwind,
    type: "company",
    archived: false,
  });
  expect(await archived(northwind)).toBe(false);
  expect(await archive(ada, true)).toEqual({ recordId: ada, type: "contact", archived: true });
  expect(await archived(ada)).toBe(true);
  const note = await interaction(await contact("Ben Ode"), "Note", "2026-11-12T10:00:00Z");
  const refused = await rejection(archive(note, true));
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toStartWith("archive_record does not work for a contact_interaction.");
});

test("an interaction is deleted on approval, only when the owner could delete it", async () => {
  const { call, contact, interaction, turn, owner, pending } = await tools();
  const ada = await contact("Ada Park");
  const own = await interaction(ada, "Mine", "2026-11-12T10:00:00Z");
  const bobs = await f.forActor(f.bob).contactInteractions.createInteraction({
    participants: [ada],
    kind: "call",
    occurredAt: new Date("2026-11-12T11:00:00Z"),
    summary: "Bob's",
  });
  const remove = (entityId: string) =>
    pending(
      "delete_records",
      { requestId: crypto.randomUUID(), recordType: "contact_interaction", recordIds: [entityId] },
      turn,
    );
  const proposalId = await remove(own);
  expect(detail("contact_interaction", await call("get_record", { recordId: own }))).toMatchObject({
    interaction: { entityId: own },
  });
  const { outcome } = (await (await ownerAgentWork(f.db, owner)).approveProposal(proposalId))
    .result;
  expect(outcome).toEqual({
    status: "executed",
    receipt: { kind: "done", tool: "delete_records" },
    result: { deleted: true, recordType: "contact_interaction", recordIds: [own] },
  });
  expect(await rejection(call("get_record", { recordId: own }))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(remove(bobs.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("deal responsibility moves to a person from the owner the agent read, and sharing needs owner access", async () => {
  const { agent, call, account } = await tools();
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const newDeal = async (title: string) =>
    String(
      (
        await call("create_crm_deal", {
          requestId: crypto.randomUUID(),
          title,
          companyEntityId: await account("Northwind"),
          stageId: stage!.id,
        })
      ).record.entityId,
    );
  const renewal = await newDeal("Renewal");
  const read = detail("deal", await call("get_record", { recordId: renewal }));
  const owner = z.object({ deal: z.object({ ownerActorEntityId: z.string() }) }).parse(read.record)
    .deal.ownerActorEntityId;
  const assign = (
    ownerActorEntityId: string,
    expectedOwnerActorEntityId: string,
    version: number,
  ) =>
    call("assign_crm_owner", {
      requestId: crypto.randomUUID(),
      entityId: renewal,
      ownerActorEntityId,
      expectedOwnerActorEntityId,
      expectedVersion: version,
      accessDecision: "keep_restricted",
    });
  expect(await assign(f.bob, owner, 1)).toEqual({ entityId: renewal, ownerActorEntityId: f.bob });
  expect(await rejection(assign(f.alice, owner, 2))).toBeInstanceOf(ConflictError);
  expect(await rejection(assign(agent.actorId, f.bob, 2))).toBeInstanceOf(ValidationError);

  const share = (recordId: string, level: "view" | null = "view") =>
    call("share_record", {
      requestId: crypto.randomUUID(),
      recordId,
      actorId: f.bob,
      level,
    });
  expect(await share(renewal)).toEqual({ recordId: renewal, actorId: f.bob, level: "view" });
  expect(await share(renewal, null)).toEqual({ recordId: renewal, actorId: f.bob, level: null });
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const bobs = await f.forActor(f.bob).crm.createDeal({
    title: "Contoso",
    companyEntityId: await account("Contoso"),
    stageId: stage!.id,
  });
  await f.forActor(f.bob).crm.share(bobs.entityId, f.alice, "edit");
  expect(await rejection(share(bobs.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(share(await account("Shared")))).toBeInstanceOf(ValidationError);
});

test("an approved stored CRM write runs as the agent", async () => {
  const { dm, owner, propose, agent } = await tools();
  const proposalId = await propose(
    "create_company",
    { requestId: crypto.randomUUID(), name: "Northwind" },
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
    result: { record: { entityId: created!.entityId } },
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
    call("change_contact_detail", {
      requestId: crypto.randomUUID(),
      action: "addIdentifier",
      contactEntityId,
      type: "phone",
      ...fields,
    });
  const error = await rejection(add({ value: "415-555-0199" }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("no country");
  const added = await add({ value: "415-555-0199", countryCode: "US" });
  expect(added.record.identifiers).toMatchObject([{ normalizedValue: "+14155550199" }]);
});

test("a contact detail change that misses a field of its action names that field", async () => {
  const { call, contact } = await tools();
  const error = await rejection(
    call("change_contact_detail", {
      requestId: crypto.randomUUID(),
      action: "addIdentifier",
      contactEntityId: await contact("Elena"),
      type: "email",
    }),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toStartWith("value: ");
});

test("a contact created from a message takes its email and company in the same call", async () => {
  const { alice, call, account } = await tools();
  const channel = await alice.createConversation({ kind: "channel", name: "sales" });
  const lead = await alice.sendMessage(
    channel.id,
    "New lead: Jordan Ames, jordan@pinecrest.example",
  );
  const companyEntityId = await account("Pinecrest Clinics");
  const created = await call("create_contact", {
    sourceMessageId: lead.id,
    requestId: crypto.randomUUID(),
    displayName: "Jordan Ames",
    email: "jordan@pinecrest.example",
    companyEntityId,
    title: "Director of Operations",
  });
  expect(created.record).toMatchObject({
    identifiers: [{ type: "email", value: "jordan@pinecrest.example" }],
    affiliations: [{ affiliation: { companyEntityId, title: "Director of Operations" } }],
  });
});

test("list_crm_records narrows deals by stage, outcome, owner, company and close date", async () => {
  const { call, account } = await tools();
  const [first, second] = await f.forActor(f.alice).crm.ensurePipeline();
  const northwind = await account("Northwind");
  const contoso = await account("Contoso");
  const deal = async (title: string, fields: Record<string, string>) =>
    String(
      (await call("create_crm_deal", { requestId: crypto.randomUUID(), title, ...fields })).record
        .entityId,
    );
  const renewal = await deal("Renewal", {
    companyEntityId: northwind,
    stageId: first!.id,
    expectedCloseDate: "2026-12-10",
  });
  await deal("Expansion", {
    companyEntityId: northwind,
    stageId: second!.id,
    expectedCloseDate: "2026-12-31",
  });
  const pilot = await deal("Pilot", {
    companyEntityId: contoso,
    stageId: first!.id,
    expectedCloseDate: "2027-01-15",
  });
  await deal("Undated", { companyEntityId: contoso, stageId: second!.id });
  await call("update_crm_deal", {
    requestId: crypto.randomUUID(),
    entityId: pilot,
    expectedVersion: 1,
    outcome: "won",
  });
  await call("assign_crm_owner", {
    requestId: crypto.randomUUID(),
    entityId: renewal,
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: 1,
    accessDecision: "keep_restricted",
  });
  const titles = async (input: Parameters<typeof call>[1]) => {
    const page = await call("list_crm_records", input);
    return page.items.map((item) => z.string().parse(item.title)).sort();
  };
  // A deal filter returns deals only, without a kind.
  expect(await titles({ stageId: first!.id })).toEqual(["Pilot", "Renewal"]);
  expect(await titles({ outcome: "won" })).toEqual(["Pilot"]);
  expect(await titles({ outcome: "open", companyEntityId: northwind })).toEqual([
    "Expansion",
    "Renewal",
  ]);
  // closeFrom is inclusive, closeBefore is exclusive, and a deal without a date matches neither.
  expect(await titles({ closeFrom: "2026-12-10", closeBefore: "2026-12-31" })).toEqual(["Renewal"]);
  expect(await titles({ closeFrom: "2026-12-31" })).toEqual(["Expansion", "Pilot"]);
  // "owner" is the agent's owner; a person is named by actor ID.
  expect(await titles({ ownerActorId: "owner" })).toEqual(["Expansion", "Pilot", "Undated"]);
  expect(await titles({ ownerActorId: f.bob })).toEqual(["Renewal"]);
  // A deal filter with another kind is refused, and the error names the fix.
  const error = await rejection(call("list_crm_records", { kind: "company", outcome: "open" }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("set kind to deal");
  // A filtered list pages with its cursor.
  const page = await call("list_crm_records", { outcome: "open", limit: 2 });
  expect(page.items).toHaveLength(2);
  const rest = await call("list_crm_records", {
    outcome: "open",
    limit: 2,
    cursor: page.nextCursor!,
  });
  expect(rest.items).toHaveLength(1);
  expect(rest.nextCursor).toBeNull();
});
