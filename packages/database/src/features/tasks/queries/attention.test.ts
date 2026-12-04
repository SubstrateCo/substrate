import { entityGrants } from "../../../core/permissions/schema";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("focus includes only accessible open assigned tasks due today or earlier, oldest due first", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const create = (
    title: string,
    dueDate: string,
    status: "not_started" | "completed" | "canceled" = "not_started",
  ) =>
    alice.tasks.create({
      projectEntityId: project.entityId,
      title,
      dueDate,
      status,
      assigneeActorEntityId: f.alice,
    });
  await create("Tomorrow", "2026-12-04");
  await create("Completed", "2026-12-01", "completed");
  await create("Canceled", "2026-12-01", "canceled");
  const today = await create("Today", "2026-12-03");
  const overdue = await create("Overdue", "2026-12-01");
  const archived = await create("Archived", "2026-12-01");
  await alice.tasks.setArchived(archived.entityId, true, project.entityId);
  await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Unassigned",
    dueDate: "2026-12-01",
  });
  expect((await alice.tasks.attention("2026-12-03")).items.map((item) => item.entityId)).toEqual([
    overdue.entityId,
    today.entityId,
  ]);
  expect(await f.forActor(f.bob).tasks.attention("2026-12-03")).toEqual({
    items: [],
    hasMore: false,
  });
  await alice.projects.archive(project.entityId);
  expect((await alice.tasks.attention("2026-12-03")).items).toEqual([]);
});

test("focus drops a task after project access is revoked, even while the assignment remains", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const project = await alice.projects.create({ name: "Private launch" });
  await alice.projects.share(project.entityId, f.bob, "view");
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Review the plan",
    dueDate: "2026-12-03",
    assigneeActorEntityId: f.bob,
  });
  expect((await bob.tasks.attention("2026-12-03")).items.map((item) => item.entityId)).toEqual([
    task.entityId,
  ]);
  await f.db
    .delete(entityGrants)
    .where(and(eq(entityGrants.entityId, project.entityId), eq(entityGrants.actorEntityId, f.bob)));
  expect(await bob.tasks.attention("2026-12-03")).toEqual({ items: [], hasMore: false });
  expect(await f.forActor(f.outsider, f.orgB).tasks.attention("2026-12-03")).toEqual({
    items: [],
    hasMore: false,
  });
});
