import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { type McpOutput } from "@substrate/contracts/agent-tools/tools";

import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import {
  entities,
  member,
  entityActivity,
  messageEntityReferences,
  workspaceTasks,
  userAgents,
  idempotentRequests,
} from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { createMessagingService } from "../../messaging/service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { fixture, executeAgentTool, turn } = executionFixture(f);

test("turns recheck the agent's Tasks switch before unattended writes and retries", async () => {
  const { identity, agentId, project } = await fixture();
  const background = { ...turn, kind: "unattended" as const };
  const create = (requestId: string) =>
    executeAgentTool(
      f.db,
      identity,
      "create_tasks",
      {
        requestId,
        records: [{ projectId: project.entityId, title: "Launch" }],
      },
      background,
    );
  const original = crypto.randomUUID();
  const created = await create(original);
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, agentId));
  const next = crypto.randomUUID();
  expect(await rejection(create(next))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(create(original))).toBeInstanceOf(AppDisabledError);
  const tasks = workspaceTasks(f.orgA);
  expect(await f.db.select({ id: tasks.entityId }).from(tasks)).toEqual([
    { id: created.output.records[0]!.recordId },
  ]);
  expect(
    await f.db.select().from(idempotentRequests).where(eq(idempotentRequests.requestId, next)),
  ).toEqual([]);
  const search = await executeAgentTool(f.db, identity, "search", { query: "Launch" }, background);
  expect(search.output.items).toEqual([]);
  await f.db.update(userAgents).set({ disabledApps: [] }).where(eq(userAgents.id, agentId));
  expect(await create(original)).toEqual(created);
});

test("bulk task updates preserve omitted fields and replay without repeating writes", async () => {
  const { call, createTask } = await fixture();
  const first = await createTask({ title: "First", priority: "high" });
  const second = await createTask({ title: "Second" });
  const input: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: first.id, changes: { dueDate: "2026-12-11" } },
      { recordId: second.id, changes: { status: "completed", assigneeActorId: "owner" } },
    ],
  };
  const result = await call("update_tasks", input);
  expect(result.records.map(({ detail }) => detail)).toMatchObject([
    { id: first.id, title: "First", priority: "high", dueDate: "2026-12-11" },
    { id: second.id, status: "completed", assignee: { id: f.alice } },
  ]);
  const activity = async () => (await call("list_activity", { recordId: first.id })).items;
  const before = await activity();
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: second.id, changes: { status: "in_progress" } }],
  });
  expect(await call("update_tasks", input)).toEqual(result);
  expect(await activity()).toEqual(before);
  expect(detail("task", await call("get_records", { recordId: second.id })).status).toBe(
    "in_progress",
  );
  expect(
    await rejection(
      call("update_tasks", {
        ...input,
        updates: [{ recordId: first.id, changes: { status: "completed" } }],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("bulk task updates roll back earlier writes and activity when a later task is inaccessible", async () => {
  const { call, createTask } = await fixture();
  const first = await createTask({ title: "First" });
  const hiddenProject = await f.forActor(f.bob).projects.create({ name: "Private" });
  const hidden = await f.forActor(f.bob).tasks.create({
    projectEntityId: hiddenProject.entityId,
    title: "Hidden",
  });
  const before = await call("list_activity", { recordId: first.id });
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          { recordId: first.id, changes: { status: "completed" } },
          { recordId: hidden.entityId, changes: { status: "completed" } },
        ],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(detail("task", await call("get_records", { recordId: first.id })).status).toBe(
    "not_started",
  );
  expect(await call("list_activity", { recordId: first.id })).toEqual(before);
});

test("bulk task updates apply subtree moves and return the final state of each task", async () => {
  const { call, createTask } = await fixture();
  const parent = await createTask({ title: "Parent" });
  const child = await createTask({ title: "Child", parentTaskId: parent.id });
  const destination = await f.forActor(f.alice).projects.create({ name: "Destination" });
  const result = await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: child.id, changes: { status: "completed" } },
      { recordId: parent.id, changes: { projectId: destination.entityId } },
    ],
  });
  expect(result.records.map(({ detail }) => detail)).toMatchObject([
    {
      id: child.id,
      status: "completed",
      project: { id: destination.entityId },
      parent: { id: parent.id },
    },
    { id: parent.id, project: { id: destination.entityId }, parent: null },
  ]);
});

test("bulk task updates roll back a move when a later task is archived", async () => {
  const { call, createTask, project } = await fixture();
  const first = await createTask({ title: "First" });
  const archived = await createTask({ title: "Archived" });
  await call("archive_records", {
    requestId: crypto.randomUUID(),
    recordIds: [archived.id],
    archived: true,
  });
  const destination = await f.forActor(f.alice).projects.create({ name: "Destination" });
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          { recordId: first.id, changes: { projectId: destination.entityId } },
          { recordId: archived.id, changes: { status: "completed" } },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(detail("task", await call("get_records", { recordId: first.id })).project.id).toBe(
    project.entityId,
  );
  expect(detail("task", await call("get_records", { recordId: archived.id })).status).toBe(
    "not_started",
  );
});

test("a bulk update replay checks access to every task", async () => {
  const { call, createTask } = await fixture();
  const first = await createTask({ title: "Still readable" });
  const project = await f.forActor(f.bob).projects.create({ name: "Shared" });
  await f.forActor(f.bob).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const task = await f.forActor(f.bob).tasks.create({
    projectEntityId: project.entityId,
    title: "Shared task",
  });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: first.id, changes: { status: "completed" } },
      { recordId: task.entityId, changes: { status: "completed" } },
    ],
  };
  await call("update_tasks", input);
  await f.forActor(f.bob).permissions.revoke({
    entityId: project.entityId,
    actorEntityId: f.alice,
  });
  expect(await rejection(call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
});

test("task tools use the owner's access, attribute writes and keep the source message across retries", async () => {
  const { actor, human, call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const project = await f.forActor(f.bob).projects.create({ name: "Shared" });
  expect(await rejection(call("get_records", { recordId: project.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.forActor(f.bob).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const message = await human.sendMessage(channel.id, "Please follow up");
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ projectId: project.entityId, title: "Follow up", sourceMessageId: message.id }],
  };
  const created = (await call("create_tasks", input)).records[0]!.detail;
  expect(created.source).toEqual({
    type: "message",
    id: message.id,
    conversationId: channel.id,
    threadId: null,
  });
  expect((await call("create_tasks", input)).records[0]!.detail).toEqual(created);
  expect(
    await rejection(
      call("create_tasks", { ...input, records: [{ ...input.records[0], title: "Different" }] }),
    ),
  ).toBeInstanceOf(ConflictError);
  const events = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, created.id));
  expect(events).toHaveLength(2);
  expect(events.every((event) => event.actorEntityId === actor.entityId)).toBe(true);
  const [source] = await f.db
    .select()
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, created.id));
  expect(source).toMatchObject({ purpose: "source", createdByActorEntityId: actor.entityId });
  const discussionId = await f.forActor(f.alice).tasks.ensureDiscussion(created.id);
  const root = await human.sendMessage(discussionId, "Progress here");
  const posted = await call("reply", {
    requestId: crypto.randomUUID(),
    to: { recordId: created.id, threadId: root.id },
    body: "Working on it",
  });
  const { conversationId } = posted;
  expect((await call("read_thread", { messageId: root.id })).replies.items[0]).toMatchObject({
    id: posted.messageId,
    author: { id: actor.entityId },
  });
  const updated = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: created.id, changes: { status: "completed" } }],
    })
  ).records[0]!.detail;
  expect(updated).toMatchObject({
    status: "completed",
    discussionConversationId: conversationId,
    linked: { messageCount: 1 },
  });
  expect(
    detail("project", await call("get_records", { recordId: project.entityId })).taskCounts,
  ).toMatchObject({
    completed: 1,
    not_started: 0,
  });
  expect(
    (await call("list_tasks", { projectId: project.entityId, statuses: ["completed"] })).items.map(
      (item) => item.id,
    ),
  ).toEqual([created.id]);
  const activity = await call("list_activity", { recordId: created.id });
  expect(activity.items).toHaveLength(3);
  expect(activity.items.every((item) => item.actor.type === "agent")).toBe(true);
  const link = (linked: boolean) => ({
    requestId: crypto.randomUUID(),
    updates: [{ messageId: message.id, recordId: created.id, linked }],
  });
  const attached = [
    await call("update_record_links", link(true)),
    await call("update_record_links", link(true)),
  ];
  const result = { ...link(true).updates[0]!, relation: "related_to" as const };
  expect(attached).toEqual([{ records: [result] }, { records: [result] }]);
  const messageRecords = async () =>
    (await call("read_thread", { messageId: message.id })).root.records;
  expect(
    (await messageRecords()).map((record) => `${record.kind}:${record.id}`).toSorted(),
  ).toEqual([`attachment:${created.id}`, `origin:${created.id}`]);
  expect(await call("update_record_links", link(false))).toEqual({
    records: [{ ...result, linked: false }],
  });
  expect(
    detail("task", await call("get_records", { recordId: created.id })).linked.messages.map(
      (item) => item.kind,
    ),
  ).toEqual(["origin"]);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, created.id));
  expect(await messageRecords()).toEqual([]);
  await f.db.update(entities).set({ deletedAt: null }).where(eq(entities.entityId, created.id));
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(await rejection(call("create_tasks", input))).toBeInstanceOf(AccessDeniedError);
});

test("a task created from a thread reply links to a message that read_thread can open", async () => {
  const { human, call, createTask } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const root = await human.sendMessage(channel.id, "Launch plan");
  const first = await human.sendMessage(channel.id, "We need a checklist", root.id);
  await human.sendMessage(channel.id, "Agreed", root.id);
  const task = await createTask({ title: "Write checklist", sourceMessageId: first.id });
  const [linked] = detail("task", await call("get_records", { recordId: task.id })).linked.messages;
  expect(linked).toMatchObject({
    id: first.id,
    threadId: root.id,
    text: "We need a checklist",
  });
  const thread = await call("read_thread", { messageId: linked!.id });
  expect(thread.root.body).toBe("Launch plan");
  expect(thread.replies.items.map((item) => item.body)).toEqual(["We need a checklist", "Agreed"]);
});

test("task counts and links leave out messages in conversations the caller cannot see", async () => {
  const { human, call, createTask, project } = await fixture();
  await f.forActor(f.alice).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const task = await createTask({ title: "Launch" });
  const bob = createMessagingService(f.db, { organizationId: f.orgA, userId: "bob" });
  const hidden = await bob.createConversation({ kind: "channel", name: "bob-only", private: true });
  await bob.sendMessage(hidden.id, `See @[task:${task.id}]`);
  const visible = await human.createConversation({ kind: "channel", name: "general" });
  const mention = await human.sendMessage(visible.id, `Working on @[task:${task.id}]`);
  const { linked } = detail("task", await call("get_records", { recordId: task.id }));
  expect(linked.messageCount).toBe(1);
  expect(linked.messages.map((item) => [item.kind, item.id])).toEqual([["mention", mention.id]]);
  expect(
    (await call("list_related", { recordId: task.id, group: "messages" })).messages?.items.map(
      (item) => item.messageId,
    ),
  ).toEqual([mention.id]);
});

test("get_records returns the parent and counts only live subtasks", async () => {
  const { call, createTask } = await fixture();
  const parent = await createTask({ title: "Launch" });
  const kept = await createTask({ title: "Checklist", parentTaskId: parent.id });
  const removed = await createTask({ title: "Dropped", parentTaskId: parent.id });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, removed.id));
  expect(detail("task", await call("get_records", { recordId: parent.id }))).toMatchObject({
    parent: null,
    subtaskCount: 1,
    discussionConversationId: null,
  });
  expect(detail("task", await call("get_records", { recordId: kept.id })).parent).toEqual({
    id: parent.id,
    title: "Launch",
  });
});

test("the people picker stays human-only while tasks can be assigned directly to the owner's agents", async () => {
  const { actor, call, createTask, project } = await fixture();
  expect(
    (await call("list_assignees", { projectId: project.entityId, query: "resea" })).items,
  ).toEqual([]);
  const mine = await createTask({ title: "Mine", assigneeActorId: actor.entityId });
  await createTask({ title: "Unassigned" });
  expect(
    (await call("list_tasks", { projectId: project.entityId, assigneeActorId: "me" })).items.map(
      (item) => item.id,
    ),
  ).toEqual([mine.id]);
});

test("list_assignees also finds a person who cannot open the project yet, marked not assignable", async () => {
  const { call, project } = await fixture();
  const { items } = await call("list_assignees", { projectId: project.entityId, query: "bob" });
  expect(items).toEqual([{ id: f.bob, name: "Bob", type: "human", assignable: false }]);
});

test("list_assignees without a project finds people but not agents", async () => {
  const { actor, call } = await fixture();
  expect((await call("list_assignees", { query: "bob" })).items).toEqual([
    { id: f.bob, name: "Bob", type: "human" },
  ]);
  expect((await call("list_assignees", {})).items.map((item) => item.id)).not.toContain(
    actor.entityId,
  );
});

test("list_tasks reaches every match while the agent completes the tasks it has read", async () => {
  const { call, createTask, project } = await fixture();
  const created = [];
  for (const title of ["One", "Two", "Three", "Four", "Five"])
    created.push((await createTask({ title })).id);
  const input = { projectId: project.entityId, statuses: ["not_started"], limit: 2 };
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page: McpOutput<"list_tasks"> = await call(
      "list_tasks",
      cursor ? { ...input, cursor } : input,
    );
    for (const item of page.items) {
      seen.push(item.id);
      await call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: item.id, changes: { status: "completed" } }],
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen).toEqual(created.toReversed());
});

test("list_tasks without a project finds the owner's overdue tasks in every active project", async () => {
  const { call, project, actor } = await fixture();
  const projects = f.forActor(f.alice).projects;
  const other = await projects.create({ name: "Other" });
  const archived = await projects.create({ name: "Old" });
  const task = (
    projectId: string,
    title: string,
    fields: { assigneeActorId: string; dueDate: string; status?: string },
  ) =>
    call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId, title, ...fields }],
    }).then(({ records }) => records[0]!.detail);
  const late = await task(project.entityId, "Late", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
  });
  const lateElsewhere = await task(other.entityId, "Late elsewhere", {
    assigneeActorId: "owner",
    dueDate: "2026-01-06",
  });
  await task(project.entityId, "Later", { assigneeActorId: "owner", dueDate: "2026-03-01" });
  const legacy = await task(project.entityId, "Late, mine", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
  });
  await f.db
    .update(entities)
    .set({ responsibleActorEntityId: actor.entityId })
    .where(eq(entities.entityId, legacy.id));
  await task(project.entityId, "Late, done", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
    status: "completed",
  });
  await task(archived.entityId, "Late, archived", {
    assigneeActorId: "owner",
    dueDate: "2026-01-05",
  });
  await projects.archive(archived.entityId);
  expect(late.assignee).toMatchObject({ id: f.alice });

  const { items } = await call("list_tasks", {
    assigneeActorId: "owner",
    dueBefore: "2026-02-01",
    statuses: ["not_started", "in_progress", "in_review"],
  });
  expect(items.map((item) => `${item.title} in ${item.project.name}`).sort()).toEqual([
    "Late elsewhere in Other",
    "Late in Work",
  ]);
  expect(items.map((item) => item.id).sort()).toEqual([late.id, lateElsewhere.id].sort());
});

test("list_tasks without a project leaves out projects the owner cannot open", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const hidden = await f.forActor(f.bob).projects.create({ name: "Private" });
  await f.forActor(f.bob).tasks.create({ projectEntityId: hidden.entityId, title: "Secret" });
  expect((await call("list_tasks", {})).items).toEqual([]);
});

test("a task hit of a search carries status, priority, due date and project, without a task read", async () => {
  const { call, createTask } = await fixture();
  await createTask({ title: "Renew zebra contract", dueDate: "2026-12-01", priority: "high" });
  const { items } = await call("search", { query: "zebra", type: "task" });
  expect(items).toMatchObject([
    {
      title: "Renew zebra contract",
      status: "not_started",
      priority: "high",
      dueDate: "2026-12-01",
      projectName: "Work",
    },
  ]);
});

test("a project hit of a search says whether the project is archived", async () => {
  const { call, project } = await fixture();
  const projects = f.forActor(f.alice).projects;
  const old = await projects.create({ name: "Old Work" });
  await projects.archive(old.entityId);
  const { items } = await call("search", { query: "work", match: "name", type: "project" });
  expect(items.map((item) => [item.id, "archived" in item && item.archived])).toEqual(
    expect.arrayContaining([
      [project.entityId, false],
      [old.entityId, true],
    ]),
  );
});
