import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { listActivity } from "../../activity/activity";
import { entityActivity } from "../../activity/schema";
import { messageEntityReferences } from "../../context/schema";
import { queryTaskDetail, queryTasks } from "./queries";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("task export pages use stable IDs and exclude deleted tasks and other projects", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Export" });
  const other = await alice.projects.create({ name: "Other" });
  const records = [];
  for (let i = 0; i < 4; i++)
    records.push(
      await alice.tasks.create({ projectEntityId: project.entityId, title: `Task ${i}` }),
    );
  await alice.tasks.create({ projectEntityId: other.entityId, title: "Hidden" });
  await alice.tasks.delete(records[0]!.entityId, project.entityId);
  const expected = records
    .slice(1)
    .map((row) => row.entityId)
    .sort();
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const first = await queryTasks(ctx, {
    projectEntityId: project.entityId,
    ascending: true,
    limit: 2,
  });
  const second = await queryTasks(ctx, {
    projectEntityId: project.entityId,
    ascending: true,
    limit: 2,
    afterEntityId: first.at(-1)!.task.entityId,
  });
  expect([...first, ...second].map((row) => row.task.entityId)).toEqual(expected);
  expect(f.forActor(f.bob).tasks.exportPage(project.entityId)).rejects.toThrow();
});

test("newest-first task pages keep their place among tasks changed within one millisecond", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Ties" });
  const made = [];
  for (let index = 0; index < 4; index++)
    made.push(await alice.tasks.create({ projectEntityId: project.entityId, title: `T${index}` }));
  // One millisecond, microseconds apart, newest first in ID order: the older tasks have larger IDs.
  for (const [index, task] of made.entries())
    await f.db
      .update(entities)
      .set({
        updatedAt: sql`'2026-01-01T00:00:00.000Z'::timestamptz + ${3 - index} * interval '1 microsecond'`,
      })
      .where(eq(entities.entityId, task.entityId));
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const seen: string[] = [];
  let before: { at: string; id: string } | undefined;
  for (let page = 0; page < 5; page++) {
    const [row] = await queryTasks(ctx, { projectEntityId: project.entityId, limit: 1, before });
    if (!row) break;
    seen.push(row.task.entityId);
    before = { at: row.cursorUpdatedAt, id: row.task.entityId };
  }
  expect(seen).toEqual(made.map((task) => task.entityId));
});

test("task activity shows current person names and agents on behalf of their owner", async () => {
  const agent = await ownedAgent(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Labels" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Target" });
  await f.db.insert(entityActivity).values({
    organizationId: f.orgA,
    entityId: task.entityId,
    entityType: "task",
    actorEntityId: agent.actorId,
    action: "status_changed",
  });
  await f.db.update(user).set({ name: "New human name" }).where(eq(user.id, "alice"));
  await f.db
    .update(userAgents)
    .set({ name: "New agent name" })
    .where(eq(userAgents.id, agent.agentId));
  const { db, queries } = recordQueries();
  const activity = await listActivity(
    new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }),
    task.entityId,
  );
  const actor = (id: string) => activity.items.find((row) => row.actorEntityId === id)?.actor;
  expect(actor(agent.actorId)?.displayName).toBe("Agent on behalf of New human name");
  expect(actor(f.alice)?.displayName).toBe("New human name");
  expect(JSON.stringify(activity)).not.toContain("New agent name");
  expect(queries.filter((query) => query.includes('from "entity_activity"'))).toHaveLength(1);
});

test("task lists join current assignee names without per-task identity subplans", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Assignees" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Assigned",
    assigneeActorEntityId: f.alice,
  });
  const unassigned = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Unassigned",
  });
  await f.db.update(user).set({ name: "Renamed" }).where(eq(user.id, "alice"));
  const { db, queries, parameters } = recordQueries();
  const rows = await queryTasks(
    new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }),
    { projectEntityId: project.entityId },
  );
  expect(rows.find((row) => row.task.entityId === task.entityId)?.assignee).toEqual({
    id: f.alice,
    name: "Renamed",
    type: "human",
  });
  expect(rows.find((row) => row.task.entityId === unassigned.entityId)?.assignee).toBeNull();
  expect(queries).toHaveLength(2);
  const plan = await f.db.$client.unsafe(
    `explain (format json) ${queries[1]}`,
    // SAFETY: these are the values recorded for this statement.
    parameters[1] as never[],
  );
  const serializedPlan = JSON.stringify(plan);
  expect(serializedPlan).not.toContain('"Alias":"dn_user"');
  expect(serializedPlan).not.toContain('"Alias":"dn_agent"');
});

test("task detail loads structural discussion, counts and first visible source in one statement", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Detail" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Parent" });
  const child = await alice.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: task.entityId,
    title: "Child",
  });
  const liveChild = await alice.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: task.entityId,
    title: "Live child",
  });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, child.entityId));
  const discussionConversationId = await alice.tasks.ensureDiscussion(task.entityId);
  const messaging = f.messaging("alice");
  const visible = await messaging.createConversation({ kind: "channel", name: "visible" });
  const hidden = await messaging.createConversation({
    kind: "channel",
    name: "hidden",
    private: true,
  });
  const first = await messaging.sendMessage(visible.id, "First source");
  const second = await messaging.sendMessage(visible.id, "Second source");
  const secret = await messaging.sendMessage(hidden.id, "Hidden source");
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await f.db.insert(messageEntityReferences).values([
    ...[first, second, secret].map((message, index) => ({
      organizationId: f.orgA,
      conversationId: message.conversationId,
      messageId: message.id,
      entityId: task.entityId,
      entityType: "task" as const,
      purpose: "source" as const,
      createdByActorEntityId: f.alice,
      createdAt: new Date(index === 2 ? "2026-01-01" : `2026-01-0${index + 2}`),
    })),
    {
      organizationId: f.orgA,
      conversationId: visible.id,
      messageId: first.id,
      entityId: task.entityId,
      entityType: "task",
      purpose: "association",
      createdByActorEntityId: f.alice,
    },
  ]);
  const { db, queries } = recordQueries();
  const ctx = new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.bob });
  const identity = { organizationId: f.orgA, userId: "bob" };
  expect(await queryTaskDetail(ctx, identity, task)).toMatchObject({
    detail: {
      projectName: "Detail",
      subtaskCount: 1,
      discussionConversationId,
      parent: null,
      assignee: null,
    },
    source: { id: first.id, conversationId: visible.id, threadId: null },
  });
  expect(queries).toHaveLength(1);
  queries.length = 0;
  expect(await queryTaskDetail(ctx, identity, liveChild)).toMatchObject({
    detail: {
      parent: { id: task.entityId, title: "Parent" },
      subtaskCount: 0,
      discussionConversationId: null,
    },
    source: undefined,
  });
  expect(queries).toHaveLength(1);
});
