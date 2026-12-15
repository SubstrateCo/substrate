import { setArchived } from "../../../core/entities/archive";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();
const links = async (userId: string, entityId: string) => {
  await f.verifyEmails();
  return (await f.context(userId).related(entityId, { group: "links" })).links!.items;
};

for (const archived of ["task", "project"] as const) {
  test(`all related-link paths reject an archived ${archived} at either end`, async () => {
    await f.verifyEmails();
    const a = f.forActor(f.alice);
    const project = await a.projects.create({ name: "Project" });
    const task = await a.tasks.create({ projectEntityId: project.entityId, title: "Task" });
    const other = await a.contacts.createContact({ displayName: "Contact" });
    const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
    const id = archived === "task" ? task.entityId : project.entityId;
    await setArchived(ctx, await ctx.requireAccess(id, "edit"), true);
    for (const [entityId, otherEntityId] of [
      [task.entityId, other.entityId],
      [other.entityId, task.entityId],
    ] as const) {
      expect(await rejection(a.links.create({ entityId, otherEntityId }))).toMatchObject({
        name: "ValidationError",
      });
      expect(
        await rejection(f.context().changeRecordLink(entityId, otherEntityId, false)),
      ).toMatchObject({ name: "ValidationError" });
    }
    expect(await links("alice", task.entityId)).toEqual([]);
  });
}

test("context links check both ends, navigate in both directions, and never grant access", async () => {
  await f.verifyEmails();
  const a = f.forActor(f.alice);
  const b = f.forActor(f.bob);
  // Deals are shared through grants; companies and contacts are workspace-wide.
  const buyer = await a.contacts.createContact({ displayName: "Buyer" });
  const [stage] = await a.crm.ensurePipeline();
  const deal = (title: string) =>
    a.crm.createDeal({ title, contactEntityIds: [buyer.entityId], stageId: stage!.id });
  const source = await deal("Source");
  const target = await deal("Restricted target");
  await a.crm.share(source.entityId, f.bob, "edit");
  expect(
    await rejection(f.context("bob").changeRecordLink(source.entityId, target.entityId, false)),
  ).toMatchObject({ name: "AccessDeniedError" });
  await f.context().changeRecordLink(source.entityId, target.entityId, false);
  expect(await links("bob", source.entityId)).toEqual([]);
  await a.crm.share(target.entityId, f.bob, "view");
  expect(await links("bob", source.entityId)).toMatchObject([
    { entityId: target.entityId, title: "Restricted target" },
  ]);
  expect(await links("bob", target.entityId)).toMatchObject([
    { entityId: source.entityId, title: "Source" },
  ]);
  expect(
    await rejection(f.context("bob").changeRecordLink(target.entityId, source.entityId, true)),
  ).toMatchObject({ name: "AccessDeniedError" });
  await a.crm.revoke(target.entityId, f.bob);
  expect(await links("bob", source.entityId)).toEqual([]);
  expect(
    await rejection(f.context("bob").changeRecordLink(source.entityId, target.entityId, true)),
  ).toMatchObject({ name: "AccessDeniedError" });
  await a.crm.share(target.entityId, f.bob, "view");
  await f.context("bob").changeRecordLink(source.entityId, target.entityId, true);
  expect(await links("alice", source.entityId)).toEqual([]);
  expect(await links("alice", target.entityId)).toEqual([]);
  expect((await b.crm.getDeal(target.entityId)).level).toBe("view");
});

test("context links reject foreign, unsupported, self and archived sources", async () => {
  await f.verifyEmails();
  const a = f.forActor(f.alice);
  const source = await a.companies.createCompany({ name: "Source" });
  const foreign = await f.forActor(f.outsider, f.orgB).companies.createCompany({ name: "Foreign" });
  expect(
    await rejection(f.context().changeRecordLink(source.entityId, foreign.entityId, false)),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect(
    await rejection(f.context().changeRecordLink(source.entityId, f.alice, false)),
  ).toMatchObject({
    name: "AccessDeniedError",
  });
  expect(
    await rejection(f.context().changeRecordLink(source.entityId, source.entityId, false)),
  ).toMatchObject({ name: "ValidationError" });
  const contact = await a.contacts.createContact({ displayName: "Contact" });
  await a.companies.archiveCompany(source.entityId, true);
  expect(
    await rejection(f.context().changeRecordLink(source.entityId, contact.entityId, false)),
  ).toMatchObject({ name: "ValidationError" });
  expect(await links("alice", source.entityId)).toEqual([]);
});

test("work records can create and remove directory links through the same write surface", async () => {
  await f.verifyEmails();
  const a = f.forActor(f.alice);
  const account = await a.companies.createCompany({ name: "Customer" });
  const project = await a.projects.create({ name: "Delivery" });
  await f.context().changeRecordLink(project.entityId, account.entityId, false);
  expect(await links("alice", project.entityId)).toMatchObject([
    { entityId: account.entityId, entityType: "company", title: "Customer" },
  ]);
  await f.context().changeRecordLink(project.entityId, account.entityId, true);
  expect(await links("alice", project.entityId)).toEqual([]);
  expect(await links("alice", account.entityId)).toEqual([]);
  const activity = (await a.activity.list(project.entityId)).items;
  expect(activity.filter((item) => item.action === "context_linked")).toHaveLength(1);
  expect(activity.filter((item) => item.action === "context_unlinked")).toHaveLength(1);
});
