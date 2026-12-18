import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { queryTasks } from "../queries/queries";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function archivedState(entityId: string) {
  const [row] = await f.db
    .select({ at: entities.archivedAt, by: entities.archivedByActorEntityId })
    .from(entities)
    .where(eq(entities.entityId, entityId));
  return row!;
}

async function project() {
  const alice = f.forActor(f.alice);
  const made = await alice.projects.create({ name: "Launch" });
  const parent = await alice.tasks.create({
    projectEntityId: made.entityId,
    title: "Parent",
    status: "in_progress",
  });
  const child = await alice.tasks.create({
    projectEntityId: made.entityId,
    parentTaskEntityId: parent.entityId,
    title: "Child",
  });
  return { alice, project: made, parent, child };
}

test("editors archive and restore one task; its status and subtasks stay as they were", async () => {
  const { alice, project: made, parent, child } = await project();
  await alice.permissions.grant({ entityId: made.entityId, actorEntityId: f.bob, level: "edit" });
  const bob = f.forActor(f.bob);
  await bob.tasks.setArchived(parent.entityId, true, made.entityId);
  expect(await archivedState(parent.entityId)).toMatchObject({ by: f.bob });
  expect((await archivedState(parent.entityId)).at).toBeInstanceOf(Date);
  expect(await archivedState(child.entityId)).toEqual({ at: null, by: null });
  expect((await alice.tasks.get(parent.entityId)).status).toBe("in_progress");

  await bob.tasks.setArchived(parent.entityId, false);
  expect(await archivedState(parent.entityId)).toEqual({ at: null, by: null });
});

test("archiving a task checks it once, and only in the project the caller names", async () => {
  const { alice, project: made, parent } = await project();
  const other = await alice.projects.create({ name: "Other" });
  expect(
    await rejection(alice.tasks.setArchived(parent.entityId, true, other.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  const measured = await measureDatabaseWork(() =>
    alice.tasks.setArchived(parent.entityId, true, made.entityId),
  );
  expect((await archivedState(parent.entityId)).by).toBe(f.alice);
  // BEGIN, the access check, the project's archive check, the update, the event, COMMIT.
  expect(measured.statements).toBeLessThanOrEqual(6);
});

test("viewers and other organizations cannot archive a task", async () => {
  const { alice, project: made, parent } = await project();
  await alice.permissions.grant({ entityId: made.entityId, actorEntityId: f.bob, level: "view" });
  expect(
    await rejection(f.forActor(f.bob).tasks.setArchived(parent.entityId, true)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).tasks.setArchived(parent.entityId, true)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await archivedState(parent.entityId)).toEqual({ at: null, by: null });
});

test("a task in an archived project cannot be archived or restored", async () => {
  const { alice, project: made, parent, child } = await project();
  await alice.tasks.setArchived(child.entityId, true);
  await alice.projects.archive(made.entityId);
  expect(await rejection(alice.tasks.setArchived(parent.entityId, true))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(alice.tasks.setArchived(child.entityId, false))).toBeInstanceOf(
    ValidationError,
  );
});

test("an archived task is read-only until it is restored, but can still be deleted", async () => {
  const { alice, project: made, parent, child } = await project();
  const other = await alice.tasks.create({ projectEntityId: made.entityId, title: "Other" });
  await alice.tasks.setArchived(parent.entityId, true);
  const refusals = [
    () => alice.tasks.update(parent.entityId, { title: "Renamed" }),
    () => alice.tasks.move(parent.entityId, made.entityId, made.entityId, other.entityId),
    () => alice.tasks.move(child.entityId, made.entityId, made.entityId, parent.entityId),
    () => alice.tasks.addLink(parent.entityId, "blocks", other.entityId),
    () => alice.tasks.addLink(other.entityId, "blocks", parent.entityId),
    () =>
      alice.tasks.create({
        projectEntityId: made.entityId,
        parentTaskEntityId: parent.entityId,
        title: "New child",
      }),
  ];
  for (const refused of refusals)
    expect(await rejection(refused())).toBeInstanceOf(ValidationError);
  expect((await alice.tasks.get(parent.entityId)).title).toBe("Parent");

  await alice.tasks.setArchived(parent.entityId, false);
  expect((await alice.tasks.update(parent.entityId, { title: "Renamed" })).title).toBe("Renamed");

  await alice.tasks.setArchived(other.entityId, true);
  await alice.tasks.delete(other.entityId, made.entityId);
  expect(await rejection(alice.tasks.get(other.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("task lists leave archived tasks out unless asked; the project detail marks them", async () => {
  const { alice, project: made, parent, child } = await project();
  await alice.tasks.setArchived(parent.entityId, true);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const ids = async (archived?: RecordArchiveState) =>
    (await queryTasks(ctx, { projectEntityId: made.entityId, archived }))
      .map((row) => row.task.entityId)
      .sort();
  expect(await ids()).toEqual([child.entityId]);
  expect(await ids("archived")).toEqual([parent.entityId]);
  expect(await ids("all")).toEqual([parent.entityId, child.entityId].sort());

  // The detail lists open tasks and names the archived parent; the archive read lists it.
  const detail = await alice.projects.getDetail(made.entityId);
  expect(detail.tasks.map((task) => task.entityId)).toEqual([child.entityId]);
  expect(detail.archivedParents.map((task) => task.entityId)).toEqual([parent.entityId]);
  expect((await alice.projects.archivedTasks(made.entityId)).items).toMatchObject([
    { entityId: parent.entityId, archivedByActorEntityId: f.alice },
  ]);

  const { taskCounts } = await alice.projects.getWithTaskCounts(made.entityId);
  expect(taskCounts).toEqual([{ status: "not_started", total: 1 }]);
});
