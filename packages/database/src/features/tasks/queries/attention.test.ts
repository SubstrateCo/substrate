import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("assigned work lists every open assigned task, soonest due first and undated last", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Billing" });
  const create = (title: string, dueDate?: string, status?: "in_progress" | "completed") =>
    alice.tasks.create({
      projectEntityId: project.entityId,
      title,
      dueDate,
      status,
      assigneeActorEntityId: f.alice,
    });
  const undated = await create("Undated");
  const later = await create("Later", "2027-01-10", "in_progress");
  const overdue = await create("Overdue", "2026-11-20");
  await create("Done", "2026-11-01", "completed");
  const { items, hasMore } = await alice.tasks.assigned();
  expect(items.map((item) => item.entityId)).toEqual([
    overdue.entityId,
    later.entityId,
    undated.entityId,
  ]);
  expect(items[1]).toMatchObject({
    title: "Later",
    projectName: "Billing",
    status: "in_progress",
    dueDate: "2027-01-10",
  });
  expect(hasMore).toBe(false);
  expect((await f.forActor(f.bob).tasks.assigned()).items).toEqual([]);
});
