import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { projectRepository } from "../../projects/repository";
import { taskRepository } from "../../tasks/repository";
import { responsibleRecords } from "./responsible";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
test("responsible work pages by type and leaves out other people's and archived work", async () => {
  const ctx = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const project = await projectRepository(ctx).create({ name: "Work" });
  const tasks = taskRepository(ctx);
  const make = (title: string) =>
    tasks.create({ projectEntityId: project.entityId, title, assigneeActorEntityId: f.alice });
  const first = await make("First");
  const second = await make("Second");
  const archived = await make("Archived");
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, archived.entityId));
  await tasks.create({ projectEntityId: project.entityId, title: "Unassigned" });
  const page = await responsibleRecords(ctx, { entityType: "task", limit: 1 });
  expect(page.groups[0]!.items.map((row) => row.entityId)).toEqual([first.entityId]);
  expect(page.groups[0]!.nextCursor).toBe(first.entityId);
  const next = await responsibleRecords(ctx, {
    entityType: "task",
    after: page.groups[0]!.nextCursor!,
    limit: 1,
  });
  expect(next.groups[0]!.items.map((row) => row.entityId)).toEqual([second.entityId]);
  expect(next.groups[0]!.nextCursor).toBeNull();
  const bob = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
    userId: "bob",
  });
  expect((await responsibleRecords(bob, { entityType: "task" })).groups[0]!.items).toEqual([]);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect((await responsibleRecords(ctx, { entityType: "task" })).groups[0]!.items).toEqual([]);
  await f.db
    .update(organizationApps)
    .set({ enabled: true })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, project.entityId));
  expect((await responsibleRecords(ctx, { entityType: "task" })).groups[0]!.items).toEqual([]);
});
