import { setupDatabase } from "../../../testing/database/database";
import { notifications } from "../../notifications/schema";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function setup() {
  const alice = f.forActor(f.alice);
  const stages = await alice.crm.ensurePipeline();
  const company = await alice.companies.createCompany({ name: "Customer" });
  const [deal, other] = await Promise.all(
    ["Renewal", "Expansion"].map((title) =>
      alice.crm.createDeal({ title, companyEntityId: company.entityId, stageId: stages[0]!.id }),
    ),
  );
  await f.db.insert(notifications).values(
    [
      [f.alice, deal!.entityId],
      [f.bob, deal!.entityId],
      [f.bob, other!.entityId],
    ].map(([recipientActorEntityId, entityId]) => ({
      organizationId: f.orgA,
      recipientActorEntityId: recipientActorEntityId!,
      kind: "assignment" as const,
      entityId: entityId!,
      eventKey: crypto.randomUUID(),
    })),
  );
  return { alice, deal: deal!, other: other! };
}

const unreadAlerts = async () =>
  (await f.db.select().from(notifications))
    .filter((row) => row.kind === "assignment" && row.readAt === null)
    .map((row) => `${row.entityId}:${row.recipientActorEntityId}`)
    .sort();

for (const outcome of ["won", "lost"] as const)
  test(`a ${outcome} deal reads everyone's assignment alerts about it, and only about it`, async () => {
    const { alice, deal, other } = await setup();
    await alice.crm.transitionDeal(deal.entityId, {
      expectedVersion: deal.version,
      requestId: crypto.randomUUID(),
      stageId: deal.stageId,
      outcome,
      lostReason: outcome === "lost" ? "Budget" : null,
    });
    expect(await unreadAlerts()).toEqual([`${other.entityId}:${f.bob}`]);
  });

test("moving an open deal to another stage keeps its assignment alerts", async () => {
  const { alice, deal, other } = await setup();
  const stages = await alice.crm.ensurePipeline();
  await alice.crm.transitionDeal(deal.entityId, {
    expectedVersion: deal.version,
    requestId: crypto.randomUUID(),
    stageId: stages[1]!.id,
    outcome: "open",
    lostReason: null,
  });
  expect(await unreadAlerts()).toEqual(
    [
      `${deal.entityId}:${f.alice}`,
      `${deal.entityId}:${f.bob}`,
      `${other.entityId}:${f.bob}`,
    ].sort(),
  );
});

test("a new deal owner reads only the previous owner's alerts about it", async () => {
  const { alice, deal, other } = await setup();
  await alice.crm.assignOwner(deal.entityId, {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: deal.version,
    accessDecision: "keep_restricted",
  });
  expect(await unreadAlerts()).toEqual(
    [`${deal.entityId}:${f.bob}`, `${other.entityId}:${f.bob}`].sort(),
  );
});

const updates = async () =>
  (await f.db.select().from(notifications))
    .filter((row) => row.kind === "update")
    .map((row) => `${row.entityId}:${row.recipientActorEntityId}:${row.eventKey}`);

const activityId = async (entityId: string, action: string) =>
  (await f.forActor(f.alice).activity.list(entityId)).items.find((item) => item.action === action)!
    .id;

for (const outcome of ["won", "lost"] as const)
  test(`a ${outcome} deal tells its followers but not the actor, and reopening tells nobody`, async () => {
    await f.verifyEmails();
    const { alice, deal } = await setup();
    await alice.permissions.grant({ entityId: deal.entityId, actorEntityId: f.bob, level: "view" });
    await (await f.forSession("bob")).context.followRecord(deal.entityId, true);
    const stages = await alice.crm.ensurePipeline();
    const closed = await alice.crm.transitionDeal(deal.entityId, {
      expectedVersion: deal.version,
      requestId: crypto.randomUUID(),
      stageId: deal.stageId,
      outcome,
      lostReason: outcome === "lost" ? "Budget" : null,
    });
    expect(await updates()).toEqual([
      `${deal.entityId}:${f.bob}:${await activityId(deal.entityId, "stage_changed")}`,
    ]);
    await alice.crm.transitionDeal(deal.entityId, {
      expectedVersion: closed.version,
      requestId: crypto.randomUUID(),
      stageId: stages[1]!.id,
      outcome: "open",
      lostReason: null,
    });
    expect(await updates()).toHaveLength(1);
  });

test("a deal owner change tells only the previous owner, unless they made it", async () => {
  await f.verifyEmails();
  const { alice, deal } = await setup();
  await alice.permissions.grant({ entityId: deal.entityId, actorEntityId: f.bob, level: "view" });
  await alice.crm.assignOwner(deal.entityId, {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: deal.version,
    accessDecision: "keep_restricted",
  });
  expect(await updates()).toEqual([]);
  await alice.crm.assignOwner(deal.entityId, {
    ownerActorEntityId: f.alice,
    expectedOwnerActorEntityId: f.bob,
    expectedVersion: deal.version + 1,
    accessDecision: "keep_restricted",
  });
  const changes = (await f.forActor(f.alice).activity.list(deal.entityId)).items.filter(
    (item) => item.action === "owner_changed",
  );
  expect(await updates()).toEqual([`${deal.entityId}:${f.bob}:${changes[0]!.id}`]);
});
