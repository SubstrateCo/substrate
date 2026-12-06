import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

const f = setupDatabase();

beforeEach(async () => {
  await f.verifyEmails();
});

test("restoring a live deal writes nothing and tells nobody; archiving it still does", async () => {
  const crm = (await f.forSession("alice")).crm;
  const [stage] = (await crm.ensurePipeline()).result;
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
  const deal = (
    await crm.createDeal({ title: "Sale", companyEntityId: company.entityId, stageId: stage!.id })
  ).result;
  const restored = await measureDatabaseWork(() => crm.archive(deal.entityId, false));
  // Before: 8 statements, a version bump, a touch and 2 hints for a deal that was not archived.
  expect(restored.result.hints).toEqual([]);
  expect(restored.statements).toBeLessThanOrEqual(5);
  expect((await f.forActor(f.alice).crm.getDeal(deal.entityId)).deal.version).toBe(deal.version);
  const archived = await crm.archive(deal.entityId, true);
  expect(archived.hints.length).toBeGreaterThan(0);
  const after = await f.forActor(f.alice).crm.getDeal(deal.entityId);
  expect(after.deal.version).toBe(deal.version + 1);
  expect(after.deal.archivedAt).not.toBeNull();
});
