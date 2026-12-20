import { entities } from "../../../core/entities/schema";
import { requestFingerprint } from "../../../core/requests/once";
import { idempotentRequests } from "../../../core/requests/schema";
import { ActorRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("deal transitions replay receipts written before variant inputs existed", async () => {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Customer" });
  const [stage] = await a.crm.ensurePipeline();
  const deal = await a.crm.createDeal({
    title: "Existing sale",
    companyEntityId: company.entityId,
    stageId: stage!.id,
  });
  const input = {
    expectedVersion: 1,
    stageId: stage!.id,
    outcome: "open" as const,
    lostReason: null,
    requestId: crypto.randomUUID(),
  };
  await f.db.insert(idempotentRequests).values({
    organizationId: f.orgA,
    actorEntityId: f.alice,
    operation: "deal_transition",
    requestId: input.requestId,
    entityId: deal.entityId,
    fingerprint: requestFingerprint([deal.entityId, 1, stage!.id, "open", null]),
  });
  expect(await a.crm.transitionDeal(deal.entityId, input)).toMatchObject({
    entityId: deal.entityId,
    version: 1,
  });
  expect((await a.activity.list(deal.entityId)).items.map(({ action }) => action)).toEqual([
    "created",
  ]);
  expect(
    await rejection(a.crm.transitionDeal(deal.entityId, { ...input, outcome: "won" })),
  ).toMatchObject({ name: "ConflictError" });
});

test("deal update work budgets", async () => {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Customer" });
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  const [stage] = await a.crm.ensurePipeline();
  const input = {
    title: "Sale",
    companyEntityId: company.entityId,
    contactEntityIds: [contact.entityId],
    stageId: stage!.id,
  };
  let deal = await a.crm.createDeal(input);
  const tuples = () =>
    f.db.execute(sql`select xmin::text, ctid::text from entities where entity_id = ${deal.entityId}
    union all select xmin::text, ctid::text from crm_deals where entity_id = ${deal.entityId}`);
  const participants = () =>
    f.db.execute(sql`select xmin::text, ctid::text, is_primary from crm_deal_contacts
      where deal_entity_id = ${deal.entityId} and contact_entity_id = ${contact.entityId}`);
  const originalParticipants = await participants();
  expect(originalParticipants.map((row) => row.is_primary)).toEqual([false]);
  const before = await tuples();
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  for (const [kind, fields] of [
    ["noop", input],
    ["scalar", { ...input, title: "Edited" }],
    ["contacts", { ...input, title: "Edited", primaryContactEntityId: contact.entityId }],
  ] as const) {
    tracked.queries.length = 0;
    const work = await repos.transaction((tx) =>
      tx.crm.updateDeal(deal.entityId, deal.version, fields),
    );
    expect(tracked.queries.filter((q) => /^update /i.test(q)).length).toBeLessThanOrEqual(
      kind === "noop" ? 0 : 2,
    );
    if (kind === "contacts") {
      expect((await participants()).map((row) => row.is_primary)).toEqual([true]);
    } else {
      expect(await participants()).toEqual(originalParticipants);
    }
    if (kind === "noop") {
      expect(work.hints).toEqual([]);
      expect(work.result.version).toBe(1);
      expect(await tuples()).toEqual(before);
    }
    deal = work.result;
    expect(deal.title).toBe(fields.title);
  }
  expect(await rejection(a.crm.updateDeal(deal.entityId, 1, input))).toMatchObject({
    name: "ConflictError",
  });
  expect(
    await rejection(
      f.forActor(f.outsider, f.orgB).crm.updateDeal(deal.entityId, deal.version, input),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  await a.crm.archive(deal.entityId, true);
  const archived = (await a.crm.getDeal(deal.entityId)).deal;
  expect(await rejection(a.crm.updateDeal(deal.entityId, archived.version, input))).toMatchObject({
    name: "ValidationError",
  });
});

test("no-op transitions retain request idempotency without changing the deal or publishing hints", async () => {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Customer" });
  const contact = await a.contacts.createContact({ displayName: "Deleted buyer" });
  const [stage] = await a.crm.ensurePipeline();
  const deal = await a.crm.createDeal({
    title: "Sale",
    companyEntityId: company.entityId,
    contactEntityIds: [contact.entityId],
    primaryContactEntityId: contact.entityId,
    stageId: stage!.id,
  });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, company.entityId));
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, contact.entityId));
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const input = {
    expectedVersion: 1,
    stageId: stage!.id,
    outcome: "open" as const,
    lostReason: null,
    requestId: crypto.randomUUID(),
  };
  for (let i = 0; i < 2; i++) {
    tracked.queries.length = 0;
    const work = await repos.transaction((tx) => tx.crm.transitionDeal(deal.entityId, input));
    expect(work.result).toMatchObject({ version: 1, companyEntityId: null, closedAt: null });
    expect(work.hints).toEqual([]);
    expect(tracked.queries.filter((q) => /^update "(entities|crm_deals)"/i.test(q))).toEqual([]);
  }
  expect(
    await rejection(a.crm.transitionDeal(deal.entityId, { ...input, outcome: "won" })),
  ).toMatchObject({ name: "ConflictError" });
  const noOp = await repos.transaction((tx) =>
    tx.crm.updateDeal(deal.entityId, 1, { title: "Sale", stageId: stage!.id }),
  );
  expect(noOp.result).toMatchObject({ companyEntityId: null, version: 1 });
  expect(noOp.hints).toEqual([]);
  const retained = await f.db
    .execute(sql`select contact_entity_id, is_primary from crm_deal_contacts
    where deal_entity_id = ${deal.entityId}`);
  expect(retained).toHaveLength(1);
  expect(retained[0]).toMatchObject({ contact_entity_id: contact.entityId, is_primary: true });
});
