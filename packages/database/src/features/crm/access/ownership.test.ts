import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function newDeal(title: string) {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Customer" });
  const stages = await a.crm.ensurePipeline();
  return a.crm.createDeal({ title, companyEntityId: company.entityId, stageId: stages[0]!.id });
}

test("responsibility reassignment never grants access and requires an explicit restricted-owner decision", async () => {
  const a = f.forActor(f.alice);
  const deal = await newDeal("Private sale");
  const input = {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: 1,
    accessDecision: "require_existing_access" as const,
  };
  expect(await rejection(a.crm.assignOwner(deal.entityId, input))).toMatchObject({
    name: "ValidationError",
  });
  await a.crm.assignOwner(deal.entityId, { ...input, accessDecision: "keep_restricted" });
  expect((await a.crm.getDeal(deal.entityId)).deal.ownerActorEntityId).toBe(f.bob);
  expect(await rejection(f.forActor(f.bob).crm.getDeal(deal.entityId))).toMatchObject({
    name: "AccessDeniedError",
  });
  expect(
    await rejection(a.crm.assignOwner(deal.entityId, { ...input, expectedVersion: 2 })),
  ).toMatchObject({ name: "ConflictError" });
  expect(
    await rejection(
      a.crm.assignOwner(deal.entityId, {
        ...input,
        expectedVersion: 2,
        expectedOwnerActorEntityId: f.bob,
        ownerActorEntityId: f.outsider,
      }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
});

test("deal responsibility checks record version and accepts an already-readable human", async () => {
  const a = f.forActor(f.alice);
  const deal = await newDeal("Sale");
  await a.crm.share(deal.entityId, f.bob, "view");
  const input = {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: 1,
    accessDecision: "require_existing_access" as const,
  };
  expect(
    await rejection(a.crm.assignOwner(deal.entityId, { ...input, expectedVersion: 2 })),
  ).toMatchObject({ name: "ConflictError" });
  await a.crm.assignOwner(deal.entityId, input);
  expect((await a.crm.getDeal(deal.entityId)).deal).toMatchObject({
    ownerActorEntityId: f.bob,
    version: 2,
  });
  expect((await f.forActor(f.bob).crm.getDeal(deal.entityId)).level).toBe("view");
});

test("responsibility for an archived record cannot change until it is restored", async () => {
  const a = f.forActor(f.alice);
  const deal = await newDeal("Dormant");
  await a.crm.archive(deal.entityId, true);
  const input = {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: 2,
    accessDecision: "keep_restricted" as const,
  };
  expect(await rejection(a.crm.assignOwner(deal.entityId, input))).toMatchObject({
    name: "ValidationError",
  });
  expect((await a.crm.getDeal(deal.entityId)).deal.ownerActorEntityId).toBe(f.alice);
});

test("companies have no responsible owner", async () => {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Shared" });
  const input = {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    accessDecision: "keep_restricted" as const,
  };
  expect(await rejection(a.crm.assignOwner(company.entityId, input))).toMatchObject({
    name: "AccessDeniedError",
  });
});
