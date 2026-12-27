import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { messagingConversations, messageEntityReferences } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);

test("MCP task completion and thread settlement sync automatically without extra agent calls", async () => {
  const { human, call, createTask } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "bugs" });
  const root = await human.sendMessage(channel.id, "Bug report");
  const task = await createTask({
    title: "Fix bug",
    sourceMessageId: root.id,
    useSourceThreadAsDiscussion: true,
  });
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: task.id, changes: { status: "completed" } }],
  });
  expect((await call("read_thread", { messageId: root.id })).root.settled).not.toBeNull();
  await human.reopenMessage(root.id);
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: task.id, changes: { status: "in_progress" } }],
  });
  await call("update_threads", { requestId: crypto.randomUUID(), messageId: root.id });
  expect(detail("task", await call("get_records", { recordId: task.id })).status).toBe("completed");
});

test("an agent-created task keeps its source reply but discusses work in the original root", async () => {
  const { human, call, project } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "bugs" });
  const root = await human.sendMessage(channel.id, "Checkout is broken");
  const source = await human.sendMessage(channel.id, "Please fix the empty cart case", root.id);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        projectId: project.entityId,
        title: "Fix empty cart checkout",
        sourceMessageId: source.id,
        useSourceThreadAsDiscussion: true,
      },
    ],
  };
  const task = (await call("create_tasks", input)).records[0]!.detail;
  expect(task.source?.id).toBe(source.id);
  expect(task.discussion).toEqual({
    kind: "thread",
    conversationId: channel.id,
    threadId: root.id,
    unavailable: false,
  });
  expect((await call("create_tasks", input)).records[0]!.detail).toEqual(task);
  const posted = await call("reply", {
    requestId: crypto.randomUUID(),
    to: { recordId: task.id },
    body: "I have reproduced this",
  });
  expect(posted).toMatchObject({ conversationId: channel.id, threadId: root.id });
  expect(
    (await call("read_thread", { messageId: root.id })).replies.items.map((row) => row.id),
  ).toContain(posted.messageId);
  const session = await f.forSession("alice");
  expect(await session.context.findDiscussion(task.id)).toMatchObject({
    conversationId: channel.id,
    threadId: root.id,
  });
  await session.context.followRecord(task.id, true);
  expect(await session.context.recordFollowing(task.id)).toMatchObject({
    following: true,
    explicit: true,
  });
  expect(
    await f.db
      .select()
      .from(messagingConversations)
      .where(eq(messagingConversations.subjectEntityId, task.id)),
  ).toEqual([]);
});

test("a fixed task discussion rejects alternate reply placement and cannot be unlinked", async () => {
  const { human, call, createTask } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "bugs" });
  const root = await human.sendMessage(channel.id, "Bug report");
  const other = await human.sendMessage(channel.id, "Different topic");
  const task = await createTask({
    title: "Fix bug",
    sourceMessageId: root.id,
    useSourceThreadAsDiscussion: true,
  });
  for (const topLevel of [false, true]) {
    expect(
      await rejection(
        call("reply", {
          requestId: crypto.randomUUID(),
          to: topLevel ? { recordId: task.id } : { recordId: task.id, threadId: other.id },
          topLevel,
          body: "Wrong place",
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  }
  await call("update_record_links", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: task.id, messageId: root.id, linked: false }],
  });
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: task.id, changes: { title: "Still the same bug" } }],
  });
  expect(detail("task", await call("get_records", { recordId: task.id })).discussion).toMatchObject(
    {
      threadId: root.id,
    },
  );
});

test("source thread selection requires a live channel source and rolls back invalid creation", async () => {
  const { human, call, project } = await fixture();
  const group = await human.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const message = await human.sendMessage(group.id, "Personal request");
  for (const sourceMessageId of [undefined, message.id]) {
    const record: WorkspaceApiRequest["input"] = {
      projectId: project.entityId,
      title: "Must not exist",
      useSourceThreadAsDiscussion: true,
    };
    if (sourceMessageId) record.sourceMessageId = sourceMessageId;
    const input: WorkspaceApiRequest["input"] = {
      requestId: crypto.randomUUID(),
      records: [record],
    };
    expect(await rejection(call("create_tasks", input))).toBeInstanceOf(ValidationError);
  }
  expect((await call("list_tasks", { projectId: project.entityId })).items).toEqual([]);
});

test("losing source access or deleting its root never creates a replacement task discussion", async () => {
  const { human, call, createTask, project } = await fixture();
  const channel = await human.createConversation({
    kind: "channel",
    name: "private-bugs",
    private: true,
  });
  const root = await human.sendMessage(channel.id, "Private bug");
  const task = await createTask({
    title: "Fix private bug",
    sourceMessageId: root.id,
    useSourceThreadAsDiscussion: true,
  });
  await f.forActor(f.alice).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(await (await f.forSession("bob")).context.findDiscussion(task.id)).toMatchObject({
    conversationId: null,
    threadId: null,
    unavailable: true,
  });
  expect(await rejection(f.forActor(f.bob).tasks.ensureDiscussion(task.id))).toBeInstanceOf(
    ValidationError,
  );
  await human.deleteMessage(root.id);
  expect(detail("task", await call("get_records", { recordId: task.id })).discussion).toMatchObject(
    {
      unavailable: true,
      conversationId: null,
      threadId: null,
    },
  );
  await f.db.delete(messageEntityReferences).where(eq(messageEntityReferences.entityId, task.id));
  expect(detail("task", await call("get_records", { recordId: task.id })).discussion).toMatchObject(
    {
      kind: "thread",
      conversationId: null,
      threadId: null,
      unavailable: true,
    },
  );
  expect(
    await rejection(
      call("reply", {
        requestId: crypto.randomUUID(),
        to: { recordId: task.id },
        body: "Do not fork",
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});
