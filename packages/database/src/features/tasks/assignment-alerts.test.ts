import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../core/effects";
import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { notifications } from "../notifications/schema";
import { createFeedService } from "../notifications/service";
import { taskRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function setup() {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const [task, other] = await Promise.all(
    ["Ship", "Other"].map((title) =>
      alice.tasks.create({
        projectEntityId: project.entityId,
        title,
        assigneeActorEntityId: f.bob,
      }),
    ),
  );
  // Another person's earlier alert about the same task.
  await f.db.insert(notifications).values({
    organizationId: f.orgA,
    recipientActorEntityId: f.alice,
    kind: "assignment",
    entityId: task!.entityId,
    eventKey: "earlier",
    groupKey: `entity:${task!.entityId}`,
  });
  const update = (input: Parameters<ReturnType<typeof taskRepository>["update"]>[1]) =>
    commit(f.db, (tx) =>
      taskRepository(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      ).update(task!.entityId, input),
    );
  return { task: task!, other: other!, update };
}

const unreadAlerts = async () =>
  (await f.db.select().from(notifications))
    .filter((row) => row.kind === "assignment" && row.readAt === null)
    .map((row) => `${row.entityId}:${row.recipientActorEntityId}`)
    .sort();

for (const status of ["completed", "canceled"] as const)
  test(`a ${status} task reads everyone's assignment alerts about it, and only about it`, async () => {
    const { task, other, update } = await setup();
    await update({ status: "in_progress" });
    expect(await unreadAlerts()).toEqual(
      [
        `${task.entityId}:${f.alice}`,
        `${task.entityId}:${f.bob}`,
        `${other.entityId}:${f.bob}`,
      ].sort(),
    );
    const closed = await update({ status });
    expect(await unreadAlerts()).toEqual([`${other.entityId}:${f.bob}`]);
    for (const actor of [f.alice, f.bob])
      expect(closed.hints).toContainEqual({
        audience: realtimeKeys.actor(f.orgA, actor),
        domain: "notifications",
        scope: "read",
      });
  });

const updates = async () =>
  (await f.db.select().from(notifications))
    .filter((row) => row.kind === "update")
    .map((row) => ({
      recipient: row.recipientActorEntityId,
      entityId: row.entityId,
      eventKey: row.eventKey,
      pushDueAt: row.pushDueAt,
    }));

const activityId = async (entityId: string, action: string) =>
  (await f.forActor(f.alice).activity.list(entityId)).items.find((item) => item.action === action)!
    .id;

for (const status of ["completed", "canceled"] as const)
  test(`a ${status} task tells its followers but not the actor, in the feed only, once`, async () => {
    const { task, update } = await setup();
    await update({ status: "in_progress" });
    expect(await updates()).toEqual([]);
    await update({ status });
    expect(await updates()).toEqual([
      {
        recipient: f.bob,
        entityId: task.entityId,
        eventKey: await activityId(task.entityId, "status_changed"),
        pushDueAt: null,
      },
    ]);
  });

test("a closing update shows in the follower's feed with its actor and how the task ended", async () => {
  const { task, update } = await setup();
  await update({ status: "completed" });
  const feed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
  const group = (await feed.groups({ limit: 20, filter: "unread" })).items.find(
    (item) => item.groupKey === `entity:${task.entityId}` && item.kind === "update",
  );
  expect(group).toMatchObject({ title: "Ship", change: "completed", actorName: "Alice" });
  expect(group!.alert).toBe(false);
  await update({ status: "in_progress" });
  expect((await feed.list()).find((item) => item.kind === "update")?.change).toBe("updated");
});

test("a task's followers hear nothing when it reopens, and an unfollower hears nothing when it closes", async () => {
  const { task, update } = await setup();
  await (await f.forSession("bob")).context.followRecord(task.entityId, false);
  await update({ status: "completed" });
  await update({ status: "in_progress" });
  expect(await updates()).toEqual([]);
});

test("reassigning a task tells only the previous assignee, unless they did it", async () => {
  const { task, update } = await setup();
  await update({ assigneeActorEntityId: f.alice });
  expect(await updates()).toEqual([
    {
      recipient: f.bob,
      entityId: task.entityId,
      eventKey: await activityId(task.entityId, "assignee_changed"),
      pushDueAt: null,
    },
  ]);
  await update({ assigneeActorEntityId: f.bob });
  await commit(f.db, (tx) =>
    taskRepository(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.bob }),
    ).update(task.entityId, { assigneeActorEntityId: f.alice }),
  );
  expect(await updates()).toHaveLength(1);
});

test("reassigning a task reads only the previous assignee's alerts about it", async () => {
  const { task, other, update } = await setup();
  const reassigned = await update({ assigneeActorEntityId: f.alice });
  expect(await unreadAlerts()).toEqual(
    [`${task.entityId}:${f.alice}`, `${other.entityId}:${f.bob}`].sort(),
  );
  expect(reassigned.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "notifications",
  });
});
