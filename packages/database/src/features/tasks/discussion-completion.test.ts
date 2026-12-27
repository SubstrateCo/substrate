import { AccessDeniedError, ConflictError } from "../../errors";
import { ActorRepositories } from "../../repositories";
import { entityActivity, messagingMessages } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { raceCommit } from "../../testing/locks";
import { rejection } from "../../testing/rejection";
import { applicationEvents } from "../events";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function fixture(count = 1) {
  const repo = f.forActor(f.alice);
  const project = await repo.projects.create({ name: "Bugs" });
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "bugs", private: true });
  const root = await chat.sendMessage(channel.id, "Shipping address bug");
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const task = await f.context().createTaskFromMessage({
      requestId: crypto.randomUUID(),
      projectEntityId: project.entityId,
      messageId: root.id,
      title: `Fix bug ${index}`,
      useSourceThreadAsDiscussion: true,
    });
    ids.push(task.entityId);
  }
  const settled = async () => {
    const [row] = await f.db
      .select({ at: messagingMessages.settledAt })
      .from(messagingMessages)
      .where(eq(messagingMessages.id, root.id));
    return row?.at;
  };
  return { repo, project, chat, channel, root, ids, settled };
}

test.each([{ title: "Edit" }, { status: "completed" as const }])(
  "stale edits cannot repeat completion: %j",
  async (patch) => {
    const x = await fixture();
    const id = x.ids[0]!;
    const edit = raceCommit(
      (tx) =>
        new ActorRepositories(tx, { organizationId: f.orgA, actorEntityId: f.alice }).tasks.update(
          id,
          { status: "completed" },
        ),
      () => x.repo.tasks.update(id, patch),
    );
    expect(await rejection(edit)).toBeInstanceOf(ConflictError);
    expect(await x.repo.tasks.get(id)).toMatchObject({ status: "completed", title: "Fix bug 0" });
    expect(await x.settled()).toBeInstanceOf(Date);
    expect(
      await f.db
        .select()
        .from(entityActivity)
        .where(and(eq(entityActivity.entityId, id), eq(entityActivity.action, "status_changed"))),
    ).toHaveLength(1);
  },
);

test("completing the last task settles its main thread, not ordinary source references", async () => {
  const x = await fixture(2);
  const contextual = await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    projectEntityId: x.project.entityId,
    messageId: x.root.id,
    title: "Context only",
  });
  await x.repo.tasks.update(x.ids[0]!, { status: "completed" });
  expect(await x.settled()).toBeNull();
  await x.repo.tasks.update(x.ids[1]!, { status: "completed" });
  expect(await x.settled()).toBeInstanceOf(Date);
  expect((await x.repo.tasks.get(contextual.entityId)).status).toBe("not_started");
});

test("update listeners see field edits and both directions of settlement, skipping no-ops", async () => {
  const x = await fixture();
  const tasks: unknown[] = [];
  const threads: boolean[][] = [];
  const stopTask = applicationEvents.on(
    "task.updated",
    async ({ before, after, changedFields }) => {
      if (after.entityId === x.ids[0])
        tasks.push([before.title, after.title, before.status, after.status, changedFields]);
    },
  );
  const stopThread = applicationEvents.on("thread.updated", async ({ threadId, before, after }) => {
    if (threadId === x.root.id) threads.push([before.settled, after.settled]);
  });
  try {
    await x.repo.tasks.update(x.ids[0]!, { title: "Renamed" });
    await x.repo.tasks.update(x.ids[0]!, { status: "completed" });
    await x.chat.reopenMessage(x.root.id);
    await x.chat.reopenMessage(x.root.id);
    await x.repo.tasks.update(x.ids[0]!, { status: "completed" });
    expect(tasks).toEqual([
      ["Fix bug 0", "Renamed", "not_started", "not_started", ["title"]],
      ["Renamed", "Renamed", "not_started", "completed", ["status"]],
    ]);
    expect(threads).toEqual([
      [false, true],
      [true, false],
    ]);
  } finally {
    stopTask();
    stopThread();
  }
});

test("a failing thread listener rolls back task completion, settlement and activity", async () => {
  const x = await fixture();
  const failure = new Error("abort transaction");
  const stop = applicationEvents.on("thread.updated", async ({ threadId }) => {
    if (threadId === x.root.id) throw failure;
  });
  try {
    expect(await rejection(x.repo.tasks.update(x.ids[0]!, { status: "completed" }))).toBe(failure);
  } finally {
    stop();
  }
  expect((await x.repo.tasks.get(x.ids[0]!)).status).toBe("not_started");
  expect(await x.settled()).toBeNull();
  const events = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, x.ids[0]!), eq(entityActivity.action, "status_changed")),
    );
  expect(events).toHaveLength(0);
});

test("settling a main thread completes its linked tasks through the usual task lifecycle once", async () => {
  const x = await fixture(2);
  await x.chat.settleMessage(x.root.id);
  expect(await Promise.all(x.ids.map(async (id) => (await x.repo.tasks.get(id)).status))).toEqual([
    "completed",
    "completed",
  ]);
  await x.chat.settleMessage(x.root.id);
  const events = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, x.ids[0]!), eq(entityActivity.action, "status_changed")),
    );
  expect(events).toHaveLength(1);
  expect(events[0]?.actorEntityId).toBe(f.alice);
});

test("manual overrides persist: reopening either side and unrelated edits do not sync", async () => {
  const x = await fixture();
  await x.chat.settleMessage(x.root.id);
  await x.chat.reopenMessage(x.root.id);
  expect((await x.repo.tasks.get(x.ids[0]!)).status).toBe("completed");
  await x.repo.tasks.update(x.ids[0]!, { title: "A better title" });
  expect(await x.settled()).toBeNull();
  await x.chat.settleMessage(x.root.id);
  await x.repo.tasks.update(x.ids[0]!, { status: "in_progress" });
  expect(await x.settled()).toBeInstanceOf(Date);
  await x.chat.settleMessage(x.root.id);
  expect((await x.repo.tasks.get(x.ids[0]!)).status).toBe("in_progress");
});

test("thread settlement cannot complete inaccessible tasks and rolls back both sides", async () => {
  const x = await fixture();
  const hiddenProject = await x.repo.projects.create({ name: "Private follow-up" });
  const hiddenTask = await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    projectEntityId: hiddenProject.entityId,
    messageId: x.root.id,
    title: "Private part of the fix",
    useSourceThreadAsDiscussion: true,
  });
  await x.repo.permissions.grant({
    entityId: x.project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  await x.chat.addMembers(x.channel.id, ["bob@example.com"]);
  expect(await rejection(f.messaging("bob").settleMessage(x.root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await x.settled()).toBeNull();
  expect((await x.repo.tasks.get(x.ids[0]!)).status).toBe("not_started");
  expect((await x.repo.tasks.get(hiddenTask.entityId)).status).toBe("not_started");
});

test("concurrent completions of different tasks settle the thread after any stale claimant retries", async () => {
  const x = await fixture(2);
  const results = await Promise.allSettled(
    x.ids.map((id) => x.repo.tasks.update(id, { status: "completed" })),
  );
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      expect(result.reason).toBeInstanceOf(ConflictError);
      await x.repo.tasks.update(x.ids[index]!, { status: "completed" });
    }
  }
  expect(await Promise.all(x.ids.map(async (id) => (await x.repo.tasks.get(id)).status))).toEqual([
    "completed",
    "completed",
  ]);
  expect(await x.settled()).toBeInstanceOf(Date);
});

test("completion cannot settle a private source without access, and a removed source does not block completion", async () => {
  const x = await fixture();
  await x.repo.permissions.grant({
    entityId: x.project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(
    await rejection(f.forActor(f.bob).tasks.update(x.ids[0]!, { status: "completed" })),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await x.repo.tasks.get(x.ids[0]!)).status).toBe("not_started");
  await x.chat.deleteMessage(x.root.id);
  await x.repo.tasks.update(x.ids[0]!, { status: "completed" });
  expect((await x.repo.tasks.get(x.ids[0]!)).status).toBe("completed");
});
