import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { queryTasks } from "./queries/queries";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("task edits preserve omitted labels and validate replacements before clearing", async () => {
  const r = f.forActor(f.alice);
  const project = await r.projects.create({ name: "Labels" });
  const bug = await r.labels.create({ name: "Bug", color: "#ef4444" });
  const ready = await r.labels.create({ name: "Ready", color: "#0000ff" });
  const labelIds = [bug.id, ready.id];
  const task = await r.tasks.create({ projectEntityId: project.entityId, title: "Fix", labelIds });
  const edited = await r.tasks.update(task.entityId, { title: "Fix this" });
  expect(new Set(edited.labelIds)).toEqual(new Set(labelIds));
  for (const ids of [[crypto.randomUUID()], [bug.id, bug.id]])
    expect(await rejection(r.tasks.update(task.entityId, { labelIds: ids }))).toBeInstanceOf(
      ValidationError,
    );
  expect(new Set((await r.tasks.get(task.entityId)).labelIds)).toEqual(new Set(labelIds));
  await r.tasks.update(task.entityId, { labelIds: [] });
  expect((await r.tasks.get(task.entityId)).labelIds).toEqual([]);
  const activity = await r.activity.list(task.entityId);
  expect(activity.items.filter((item) => item.action === "labels_changed")).toHaveLength(1);
});

test("reparenting and moving a subtree preserve each task's workspace labels", async () => {
  const r = f.forActor(f.alice);
  const from = await r.projects.create({ name: "From" });
  const to = await r.projects.create({ name: "To" });
  const bug = await r.labels.create({ name: "Bug", color: "#ef4444" });
  const ready = await r.labels.create({ name: "Ready", color: "#0000ff" });
  const root = await r.tasks.create({
    projectEntityId: from.entityId,
    title: "Root",
    labelIds: [bug.id],
  });
  const child = await r.tasks.create({
    projectEntityId: from.entityId,
    title: "Child",
    labelIds: [ready.id],
  });
  const nested = await r.tasks.move(child.entityId, from.entityId, from.entityId, root.entityId);
  expect(nested.labelIds).toEqual([ready.id]);
  const moved = await r.tasks.move(root.entityId, from.entityId, to.entityId, null);
  expect(moved.labelIds).toEqual([bug.id]);
  const ids = [root.entityId, child.entityId];
  const { tasks } = await r.projects.getTasks(to.entityId, ids);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const rows = await queryTasks(ctx, { projectEntityId: to.entityId });
  const filtered = await queryTasks(ctx, { projectEntityId: to.entityId, labelIds: [ready.id] });
  expect(filtered.map((row) => row.task.entityId)).toEqual([child.entityId]);
  for (const [task, label] of [
    [root, bug],
    [child, ready],
  ] as const) {
    expect(tasks.find((item) => item.entityId === task.entityId)?.labelIds).toEqual([label.id]);
    expect(rows.find((row) => row.task.entityId === task.entityId)).toMatchObject({
      task: { labelIds: [label.id] },
      labels: [{ id: label.id, name: label.name, color: label.color }],
    });
  }
});
