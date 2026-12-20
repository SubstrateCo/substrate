import { objectProjection } from "../../../core/objects";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { crmDeals } from "../schema";
import { dealObject } from "./object";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("shared deal projections and diffs retain exact money, native versions and private roots", async () => {
  const a = f.forActor(f.alice);
  const b = f.forActor(f.bob);
  const company = await a.companies.createCompany({ name: "Customer" });
  const [stage] = await a.crm.ensurePipeline();
  const input = {
    title: "Precise sale",
    stageId: stage!.id,
    companyEntityId: company.entityId,
    amount: "999999999999999.9998",
    currency: "USD",
  };
  const deal = await a.crm.createDeal(input);
  expect(deal.amount).toBe(input.amount);
  expect((await a.crm.listDeals())[0]!.amount).toBe(input.amount);
  expect((await a.crm.dealListPage())[0]!.amount).toBe(input.amount);
  expect((await a.crm.boardDeals()).deals[0]!.amount).toBe(input.amount);
  expect((await a.crm.getDeal(deal.entityId)).deal.amount).toBe(input.amount);
  expect((await b.companies.getCompany(company.entityId)).deals).toEqual([]);
  expect(await b.crm.listDeals()).toEqual([]);
  const updated = await a.crm.updateDeal(deal.entityId, deal.version, {
    ...input,
    amount: "999999999999999.9999",
  });
  expect(updated.amount).toBe("999999999999999.9999");
  expect(updated.version).toBe(deal.version + 1);
  expect((await a.activity.list(deal.entityId)).items[0]!.changedFields).toEqual(["amount"]);
  expect(await rejection(a.crm.updateDeal(deal.entityId, deal.version, input))).toMatchObject({
    name: "ConflictError",
  });
  expect((await a.crm.getDeal(deal.entityId)).deal.amount).toBe("999999999999999.9999");
});

test("deal relation bindings read the existing company FK and contact roles without exposing new response keys", async () => {
  await f.verifyEmails();
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Customer" });
  const primary = await a.contacts.createContact({ displayName: "Buyer" });
  const secondary = await a.contacts.createContact({ displayName: "Advisor" });
  const unrelated = await a.contacts.createContact({ displayName: "Other buyer" });
  const [stage] = await a.crm.ensurePipeline();
  const deal = await a.crm.createDeal({
    title: "Sale",
    stageId: stage!.id,
    companyEntityId: company.entityId,
    contactEntityIds: [secondary.entityId, primary.entityId],
    primaryContactEntityId: primary.entityId,
  });
  await a.crm.createDeal({
    title: "Other sale",
    stageId: stage!.id,
    contactEntityIds: [unrelated.entityId],
  });
  const definition = dealObject(f.orgA);
  const [relations] = await f.db
    .select(objectProjection(definition, ["companyEntityId", "contactEntityIds"]))
    .from(crmDeals)
    .where(and(eq(crmDeals.organizationId, f.orgA), eq(crmDeals.entityId, deal.entityId)));
  expect(relations).toEqual({
    companyEntityId: company.entityId,
    contactEntityIds: [primary.entityId, secondary.entityId].sort(),
  });
  const detail = await a.crm.getDeal(deal.entityId);
  expect(Object.keys(detail.deal)).not.toContain("contactEntityIds");
  expect(detail.contacts.find(({ isPrimary }) => isPrimary)?.contact.entityId).toBe(
    primary.entityId,
  );
  expect(detail.contacts.map(({ contact }) => contact.entityId).sort()).toEqual(
    [primary.entityId, secondary.entityId].sort(),
  );
  for (const anchor of [company.entityId, primary.entityId]) {
    const visible = await f.context().related(anchor, { group: "structure" });
    expect(visible.structure!.items).toContainEqual(
      expect.objectContaining({
        entityId: deal.entityId,
        relation: "deal",
      }),
    );
    const hidden = await f.context("bob").related(anchor, { group: "structure" });
    expect(hidden.structure!.items.map(({ entityId }) => entityId)).not.toContain(deal.entityId);
  }
  await a.crm.share(deal.entityId, f.bob, "view");
  for (const anchor of [company.entityId, primary.entityId]) {
    const visible = await f.context("bob").related(anchor, { group: "structure" });
    expect(visible.structure!.items).toContainEqual(
      expect.objectContaining({
        entityId: deal.entityId,
        relation: "deal",
      }),
    );
  }
  await a.crm.revoke(deal.entityId, f.bob);
  for (const anchor of [company.entityId, primary.entityId]) {
    const hidden = await f.context("bob").related(anchor, { group: "structure" });
    expect(hidden.structure!.items.map(({ entityId }) => entityId)).not.toContain(deal.entityId);
  }
});
