import { RepositoryEffects } from "../../core/effects";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { entityActivity } from "../../schema";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { updateTask } from "./commands";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId: "alice" });

test.each([
  ["title", "text", "After", "title_changed"],
  ["description", "text", "Notes", "description_changed"],
  ["priority", "select", "high", "priority_changed"],
  ["dueDate", "date", "2028-02-29", "due_date_changed"],
] as const)(
  "one task command matches the %s binding only to its own historical activity",
  async (id, type, value, action) => {
    const x = await subscriptionFixture(f);
    const subscription = await x.subscribe({
      scope: "record",
      recordId: x.task.entityId,
      groups: ["content"],
      instructions: `Report ${id}.`,
    });
    await bindObjectFields(context(), subscription.id, {
      definitionId: "task",
      expectedRevision: 0,
      fields: [{ id, type }],
      conditions: [{ fieldId: id, operator: "equals", value }],
    });
    const ordinary = await x.subscribe({
      scope: "type",
      recordTypes: ["task"],
      groups: ["content"],
      changedFields: ["title"],
      instructions: "Keep historical title matching.",
    });
    const input = {
      title: " After ",
      description: "Notes",
      priority: "high",
      dueDate: "2028-02-29",
    } as const;
    expect(await updateTask(context(), x.task.entityId, input)).toMatchObject({
      ...input,
      title: "After",
    });
    const audits = await f.db
      .select()
      .from(entityActivity)
      .where(eq(entityActivity.entityId, x.task.entityId));
    const items = await x.items();
    expect((await x.reload(subscription)).eventsMatched).toBe(1);
    const item = items.find(
      (item) =>
        item.sourceRef.source === "subscription_event" &&
        item.sourceRef.subscriptionId === subscription.id,
    );
    const audit = audits.find((audit) => audit.action === action)!;
    expect(audit).toMatchObject({ changedFields: [], changes: null });
    expect(item?.sourceRef).toMatchObject({ activityIds: [audit.id] });
    expect((await x.reload(ordinary)).eventsMatched).toBe(1);
    await updateTask(context(), x.task.entityId, input);
    expect((await x.reload(subscription)).eventsMatched).toBe(1);
  },
);

test("invalid destination labels roll back fields, moves, activity and hints", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({
    name: "Source",
    taskLabels: [{ name: "Source only", color: "#0000ff" }],
  });
  const destination = await repos.projects.create({ name: "Destination" });
  const task = await repos.tasks.create({
    projectEntityId: source.entityId,
    title: "Before",
    labelIds: source.taskLabels.map((label) => label.id),
  });
  const before = await repos.activity.list(task.entityId);
  const ctx = new RepositoryContext(
    f.db,
    { organizationId: f.orgA, actorEntityId: f.alice },
    new RepositoryEffects(),
  );
  expect(
    await rejection(
      updateTask(ctx, task.entityId, {
        title: "After",
        projectId: destination.entityId,
        labelIds: task.labelIds,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(task).toEqual(await repos.tasks.get(task.entityId));
  expect(await repos.activity.list(task.entityId)).toEqual(before);
  expect(ctx.effects.committed(null).hints).toEqual([]);
});

test("the combined command needs edit access on both projects and preserves moving assignee checks", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Source" });
  const destination = await repos.projects.create({ name: "Destination" });
  const task = await repos.tasks.create({ projectEntityId: source.entityId, title: "Before" });
  await repos.permissions.grant({ entityId: source.entityId, actorEntityId: f.bob, level: "edit" });
  expect(
    await rejection(
      updateTask(context(f.bob), task.entityId, {
        title: "After",
        projectId: destination.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(task).toEqual(await repos.tasks.get(task.entityId));
  await repos.tasks.update(task.entityId, { assigneeActorEntityId: f.bob });
  expect(
    await rejection(updateTask(context(), task.entityId, { projectId: destination.entityId })),
  ).toBeInstanceOf(ValidationError);
  expect(await repos.tasks.get(task.entityId)).toMatchObject({
    projectEntityId: source.entityId,
    assigneeActorEntityId: f.bob,
  });
});
