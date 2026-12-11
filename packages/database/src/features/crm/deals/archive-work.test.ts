import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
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
  expect(restored.result.hints).toEqual([]);
  expect(restored.statements).toBeLessThanOrEqual(5);
  expect((await f.forActor(f.alice).crm.getDeal(deal.entityId)).deal.version).toBe(deal.version);
  const archived = await crm.archive(deal.entityId, true);
  expect(archived.hints.length).toBeGreaterThan(0);
  const after = await f.forActor(f.alice).crm.getDeal(deal.entityId);
  expect(after.deal.version).toBe(deal.version + 1);
  expect(after.deal.archivedAt).not.toBeNull();
});

test("archive and restore each reject edits that use the previous deal version", async () => {
  const repo = f.forActor(f.alice);
  const [stage] = await repo.crm.ensurePipeline();
  const company = await repo.companies.createCompany({ name: "Customer" });
  const fields = { title: "Sale", companyEntityId: company.entityId, stageId: stage!.id };
  const deal = await repo.crm.createDeal(fields);
  let version = deal.version;
  for (const archived of [true, false]) {
    await repo.crm.archive(deal.entityId, archived);
    expect(
      await rejection(
        repo.crm.updateDeal(deal.entityId, version, { ...fields, title: "Stale edit" }),
      ),
    ).toMatchObject({ name: "ConflictError" });
    version++;
    expect((await repo.crm.getDeal(deal.entityId)).deal).toMatchObject({
      title: "Sale",
      version,
    });
  }
  expect(
    (await repo.crm.updateDeal(deal.entityId, version, { ...fields, title: "Current edit" })).title,
  ).toBe("Current edit");
});
