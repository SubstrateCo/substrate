import { entities } from "../../../core/entities/schema";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("owned deals list open deals soonest close first and hide a company the owner cannot read", async () => {
  const alice = f.forActor(f.alice);
  const stages = await alice.crm.ensurePipeline();
  const acme = await alice.companies.createCompany({ name: "Acme" });
  const removed = await alice.companies.createCompany({ name: "Removed business" });
  const deal = (title: string, expectedCloseDate?: string, companyEntityId = acme.entityId) =>
    alice.crm.createDeal({ title, companyEntityId, stageId: stages[0]!.id, expectedCloseDate });
  const undated = await deal("Undated");
  const later = await deal("Later", "2027-02-01", removed.entityId);
  const soon = await deal("Soon", "2026-12-05");
  const won = await deal("Won", "2026-12-01");
  await alice.crm.transitionDeal(won.entityId, {
    expectedVersion: won.version,
    requestId: crypto.randomUUID(),
    stageId: won.stageId,
    outcome: "won",
    lostReason: null,
  });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, removed.entityId));
  const { items, hasMore } = await alice.crm.ownedDeals();
  expect(items.map((item) => item.entityId)).toEqual([
    soon.entityId,
    later.entityId,
    undated.entityId,
  ]);
  expect(items[0]).toMatchObject({
    title: "Soon",
    stageName: stages[0]!.name,
    expectedCloseDate: "2026-12-05",
    companyName: "Acme",
  });
  expect(items[1]!.companyName).toBeNull();
  expect(hasMore).toBe(false);
  expect((await f.forActor(f.bob).crm.ownedDeals()).items).toEqual([]);
});
