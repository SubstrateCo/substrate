import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { pageStatement, recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { timeline } from "./timeline";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("a company timeline page filters by its contacts' participation before loading interactions", async () => {
  const repo = f.forActor(f.alice);
  const account = await repo.companies.createCompany({ name: "Customer" });
  const buyer = await repo.contacts.create({ displayName: "Buyer" });
  await repo.contacts.setAffiliation({
    companyEntityId: account.entityId,
    contactEntityId: buyer.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  const call = await repo.contactInteractions.createInteraction({
    participants: [buyer.entityId],
    kind: "call",
    occurredAt: new Date("2026-11-10T12:00:00Z"),
    summary: "Kickoff",
  });
  const unrelated = await repo.contacts.create({ displayName: "Unrelated" });
  await repo.contactInteractions.createInteraction({
    participants: [unrelated.entityId],
    kind: "call",
    occurredAt: new Date("2026-11-11T12:00:00Z"),
    summary: "Another customer",
  });
  const recorded = recordQueries();
  const context = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const rows = await timeline(context, account.entityId);
  expect(rows.map((row) => row.entityId)).toEqual([call.entityId]);
  const { query, parameters } = pageStatement(recorded, "contact_interactions");
  expect(query).not.toContain('"entity_links"');
  expect(query).not.toContain('"contact_affiliations"');
  expect(query).toContain('"interaction_participants"."contact_entity_id" in');
  expect(parameters).toContain(buyer.entityId);
  expect(parameters).not.toContain(unrelated.entityId);
});

test("a disabled CRM app hides deal timelines but not company or contact timelines", async () => {
  const repo = f.forActor(f.alice);
  const company = await repo.companies.createCompany({ name: "Customer" });
  const contact = await repo.contacts.create({ displayName: "Buyer" });
  await repo.contacts.setAffiliation({
    companyEntityId: company.entityId,
    contactEntityId: contact.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  const [stage] = await repo.crm.ensurePipeline();
  const deal = await repo.crm.createDeal({
    title: "Sale",
    companyEntityId: company.entityId,
    contactEntityIds: [contact.entityId],
    stageId: stage!.id,
  });
  const interaction = await repo.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(),
    summary: "Customer call",
  });
  expect((await repo.crm.timeline(deal.entityId)).map((row) => row.entityId)).toEqual([
    interaction.entityId,
  ]);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "crm")));
  for (const record of [company, contact])
    expect((await repo.crm.timeline(record.entityId)).map((row) => row.entityId)).toEqual([
      interaction.entityId,
    ]);
  expect(await rejection(repo.crm.timeline(deal.entityId))).toMatchObject({
    name: "AppDisabledError",
  });
});
