import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a member can manage shared names, but cannot label private work or delete the definition", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const other = f.forActor(f.outsider, f.orgB);
  const project = await alice.projects.create({ name: "Private" });
  const { id } = await bob.labels.create({ name: "Review" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Draft",
    labelIds: [id],
  });
  await bob.labels.update(id, { name: "Review copy" });
  expect(await rejection(alice.labels.create({ name: " REVIEW COPY " }))).toBeInstanceOf(
    ConflictError,
  );
  const foreign = await other.labels.create({ name: "Review copy" });
  expect((await alice.labels.list()).map((label) => label.name)).toEqual(["Review copy"]);
  expect(await rejection(alice.labels.assign(task.entityId, { add: [foreign.id] }))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(bob.labels.assign(task.entityId, { remove: [id] }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(bob.labels.delete(id))).toBeInstanceOf(AccessDeniedError);
  expect((await alice.tasks.get(task.entityId)).labelIds).toEqual([id]);
  await alice.labels.delete(id);
  expect((await alice.tasks.get(task.entityId)).labelIds).toEqual([]);
});

test("archiving hides selections without losing them during edits and restore", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({ name: "Launch" });
  const { id } = await r.labels.create({ name: "Design" });
  const review = await r.labels.create({ name: "Review" });
  const task = await r.tasks.create({
    projectEntityId: project.entityId,
    title: "Plan",
    labelIds: [id],
  });
  await r.labels.update(id, { archived: true });
  expect((await r.tasks.get(task.entityId)).labelIds).toEqual([]);
  expect(await rejection(r.labels.assign(task.entityId, { add: [id] }))).toBeInstanceOf(
    ValidationError,
  );
  await r.tasks.update(task.entityId, { labelIds: [review.id] });
  await r.labels.update(id, { archived: false });
  expect((await r.tasks.get(task.entityId)).labelIds.sort()).toEqual([id, review.id].sort());
});

test("label deltas preserve other selections, record real changes once and reject folders", async () => {
  const r = f.forActor(f.alice);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const file = await recordFixtures.file(ctx);
  const folder = await recordFixtures.file_folder(ctx);
  const a = await r.labels.create({ name: "Finance" });
  const b = await r.labels.create({ name: "Invoices" });
  await r.labels.assign(file.entityId, { add: [a.id, b.id] });
  await r.labels.assign(file.entityId, { add: [a.id], remove: [b.id] });
  await r.labels.assign(file.entityId, { add: [a.id], remove: [b.id] });
  const history = await r.activity.list(file.entityId);
  expect(history.items.filter((item) => item.action === "labels_changed")).toHaveLength(2);
  expect(await rejection(r.labels.assign(folder.entityId, { add: [a.id] }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("search by label filters private resources before paging and excludes archived labels", async () => {
  const alice = f.forActor(f.alice);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const task = await recordFixtures.task(ctx);
  const file = await recordFixtures.file(ctx);
  const { id } = await alice.labels.create({ name: "Release" });
  await alice.labels.assign(task.entityId, { add: [id] });
  await alice.labels.assign(file.entityId, { add: [id] });
  const search = async (user: string, query = "") =>
    (await f.context(user).search({ query, labelIds: [id] })).map((row) => row.id);
  expect(new Set(await search("alice"))).toEqual(new Set([task.entityId, file.entityId]));
  expect(await search("alice", "Transcript")).toEqual([file.entityId]);
  expect(await search("bob")).toEqual([]);
  await alice.labels.update(id, { archived: true });
  expect(await search("alice")).toEqual([]);
});
