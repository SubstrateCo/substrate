import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { entities, member } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { crmStages } from "../../crm/schema";
import { crmSettings } from "../../crm/settings/settings.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { executeAgentTool, turn, fixture } = executionFixture(f);

test("CRM deal replay rechecks related account access and stages reject stale versions", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const bob = f.forActor(f.bob);
  const account = await bob.companies.createCompany({ name: "Shared customer" });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const input = {
    requestId: crypto.randomUUID(),
    title: "Sale",
    stageId: stage!.id,
    companyEntityId: account.entityId,
  };
  const deal = await call("create_crm_deal", input);
  const transition = {
    requestId: crypto.randomUUID(),
    entityId: deal.record.entityId,
    expectedVersion: 1,
    stageId: stage!.id,
    outcome: "won",
  };
  const won = await call("update_crm_deal", transition);
  expect(won.record.outcome).toBe("won");
  expect(won.record.version).toBe(2);
  expect(await call("update_crm_deal", transition)).toEqual(won);
  expect(
    await rejection(
      call("update_crm_deal", {
        ...transition,
        requestId: crypto.randomUUID(),
        outcome: "open",
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  // Companies are shared with every member; a deleted company is the one nobody can read.
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, account.entityId));
  expect(await rejection(call("create_crm_deal", input))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call("update_crm_deal", transition))).toBeInstanceOf(AccessDeniedError);
});

test("CRM settings and pipeline reads do not initialize records", async () => {
  const { identity } = await fixture();
  const setup = await executeAgentTool(f.db, identity, "get_crm_setup", {}, turn);
  expect(setup.output.settings.defaultCurrency).toBeNull();
  expect(setup.output.stages).toEqual([]);
  expect(await f.db.select().from(crmSettings)).toEqual([]);
  expect(await f.db.select().from(crmStages)).toEqual([]);
});

test("CRM settings writes require current admin capability and never rewrite deals", async () => {
  const { call } = await fixture();
  const settingsInput = { requestId: crypto.randomUUID(), defaultCurrency: "EUR" };
  expect((await call("update_crm_settings", settingsInput)).settings.defaultCurrency).toBe("EUR");
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const base = { title: "Sale", companyEntityId: account.record.entityId, stageId: stage!.id };
  const explicit = await call("create_crm_deal", {
    ...base,
    requestId: crypto.randomUUID(),
    amount: "10",
    currency: "USD",
  });
  const unknown = await call("create_crm_deal", { ...base, requestId: crypto.randomUUID() });
  expect(explicit.record.currency).toBe("USD");
  expect(explicit.record.expectedCloseDate).toBeNull();
  expect(unknown.record.amount).toBeNull();
  expect(unknown.record.currency).toBeNull();
  await call("update_crm_settings", { requestId: crypto.randomUUID(), defaultCurrency: "GBP" });
  const after = detail("deal", await call("get_record", { recordId: explicit.record.entityId }));
  expect(after.record).toHaveProperty("deal.currency", "USD");
  expect(after.record).toHaveProperty("deal.amount", explicit.record.amount);
  expect(after.record).toHaveProperty("deal.expectedCloseDate", null);
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  expect(await rejection(call("update_crm_settings", settingsInput))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      call("update_crm_settings", { requestId: crypto.randomUUID(), defaultCurrency: "EUR" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await call("get_crm_setup", {})).settings.defaultCurrency).toBe("GBP");
});

test("CRM follow-up tools use existing project tasks and expose permission-filtered core links", async () => {
  const { call, project } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const alice = f.forActor(f.alice);
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const [stage] = await f.forActor(f.bob).crm.ensurePipeline();
  const hidden = await f.forActor(f.bob).crm.createDeal({
    title: "Hidden",
    companyEntityId: account.record.entityId,
    stageId: stage!.id,
  });
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: hidden.entityId, actorEntityId: f.alice, level: "view" });
  await alice.links.create({ entityId: account.record.entityId, otherEntityId: hidden.entityId });
  await f.forActor(f.bob).permissions.revoke({ entityId: hidden.entityId, actorEntityId: f.alice });
  const input = {
    requestId: crypto.randomUUID(),
    projectId: project.entityId,
    title: "Call buyer",
    dueDate: "2026-11-20",
    sourceRecordId: account.record.entityId,
  };
  const task = await call("create_task", input);
  expect(task.project.id).toBe(project.entityId);
  expect(task.dueDate).toBe("2026-11-20");
  expect(await call("create_task", input)).toEqual(task);
  const { linked } = detail(
    "company",
    await call("get_record", { recordId: account.record.entityId }),
  );
  expect(linked.records).toMatchObject([
    // The follow-up was created from the company, so it points at the company.
    { type: "task", id: task.id, relation: "created_from", direction: "incoming" },
  ]);
  expect(linked).toMatchObject({ recordCount: 1 });
  expect(
    detail("task", await call("get_record", { recordId: task.id })).linked.records,
  ).toMatchObject([
    {
      type: "company",
      id: account.record.entityId,
      relation: "created_from",
      direction: "outgoing",
    },
  ]);
  expect(await rejection(call("get_record", { recordId: hidden.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("list_crm_records without a kind searches companies, contacts and deals, and names deal stages", async () => {
  const { call } = await fixture();
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Acme Freight",
  });
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Ann Acme",
    email: "ann@acme.example",
    companyEntityId: account.record.entityId,
    title: "Buyer",
  });
  expect(contact.record).toMatchObject({
    identifiers: [{ type: "email", value: "ann@acme.example", isPrimary: true }],
    affiliations: [{ affiliation: { companyEntityId: account.record.entityId, title: "Buyer" } }],
  });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Acme pilot",
    companyEntityId: account.record.entityId,
    stageId: stage!.id,
  });
  await call("create_company", { requestId: crypto.randomUUID(), name: "Unrelated" });

  const found = await call("list_crm_records", { search: "acme" });
  expect(new Set(found.items.map((item) => item.kind))).toEqual(
    new Set(["company", "contact", "deal"]),
  );
  expect(found.items).toHaveLength(3);
  expect(found.items.find((item) => item.kind === "deal")).toMatchObject({
    entityId: deal.record.entityId,
    stageName: stage!.name,
  });
  const read = detail("deal", await call("get_record", { recordId: deal.record.entityId }));
  expect(read.record.deal).toMatchObject({ stageName: stage!.name });
});

test("update_crm_deal with an outcome and no stage closes the deal in the stage it is in", async () => {
  const { call } = await fixture();
  const stages = await f.forActor(f.alice).crm.ensurePipeline();
  const stage = stages.at(1)!;
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Harbor",
  });
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Harbor pilot",
    companyEntityId: account.record.entityId,
    stageId: stage.id,
  });
  const won = await call("update_crm_deal", {
    requestId: crypto.randomUUID(),
    entityId: deal.record.entityId,
    expectedVersion: 1,
    outcome: "won",
  });
  expect(won.record).toMatchObject({ outcome: "won", stageId: stage.id });
});

test("update_crm_deal changes only the supplied fields and keeps the deal's contacts", async () => {
  const { call } = await fixture();
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Brightline",
    summary: "Freight broker.",
  });
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Elena",
  });
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Annual plan",
    companyEntityId: account.record.entityId,
    contactEntityIds: [contact.record.entityId],
    primaryContactEntityId: contact.record.entityId,
    stageId: stage!.id,
    amount: "48000",
    currency: "USD",
    expectedCloseDate: "2026-12-18",
  });
  await call("update_crm_deal", {
    requestId: crypto.randomUUID(),
    entityId: deal.record.entityId,
    expectedVersion: 1,
    amount: "78000",
  });
  const read = detail("deal", await call("get_record", { recordId: deal.record.entityId }));
  expect(read.record.deal).toMatchObject({
    title: "Annual plan",
    amount: "78000.0000",
    currency: "USD",
    expectedCloseDate: "2026-12-18",
    companyEntityId: account.record.entityId,
  });
  expect(read.record.contacts).toMatchObject([
    { contact: { entityId: contact.record.entityId }, isPrimary: true },
  ]);

  await call("update_company", {
    requestId: crypto.randomUUID(),
    entityId: account.record.entityId,
    domain: "brightline.example",
  });
  const kept = detail("company", await call("get_record", { recordId: account.record.entityId }));
  expect(kept.record.company).toMatchObject({
    name: "Brightline",
    summary: "Freight broker.",
    domain: "brightline.example",
  });
});

test("company knowledge executes through the existing tool and replay rechecks every source", async () => {
  const { call } = await fixture();
  const repo = f.forActor(f.alice);
  const company = await repo.companies.createCompany({ name: "Acme", summary: "Keep owner text." });
  const contact = await repo.contacts.create({ displayName: "Customer" });
  const interaction = await repo.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(),
    summary: "The customer is waiting for a pilot date.",
  });
  await repo.links.create({ entityId: company.entityId, otherEntityId: interaction.entityId });
  const input = {
    requestId: crypto.randomUUID(),
    entityId: company.entityId,
    knowledge: {
      expectedSummary: company.summary,
      sources: [{ interactionId: interaction.entityId, expectedSummary: interaction.summary }],
      findings: [
        {
          text: "Pilot date remains open.",
          status: "open" as const,
          sourceInteractionIds: [interaction.entityId],
        },
      ],
    },
  };
  expect(
    await rejection(
      call("update_company", {
        ...input,
        requestId: crypto.randomUUID(),
        extensions: { expectedSchemaVersion: 1, expectedVersion: 0 },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repo.companies.getCompany(company.entityId)).company.summary).toBe(company.summary);
  const result = await call("update_company", input);
  expect(result.record.summary).toContain("[open] Pilot date remains open.");
  expect(await call("update_company", input)).toEqual(result);
  expect((await repo.companies.getCompany(company.entityId)).company.summary).toStartWith(
    "Keep owner text.",
  );
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, interaction.entityId));
  expect(await rejection(call("update_company", input))).toBeInstanceOf(AccessDeniedError);
});
