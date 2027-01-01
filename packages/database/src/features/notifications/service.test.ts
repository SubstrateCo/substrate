import { attentionHint, realtimeKeys } from "@substrate/contracts/realtime";

import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { organizationApps } from "../../core/apps/schema";
import { user } from "../../core/authentication/schema";
import { commit } from "../../core/effects";
import { member } from "../../core/organizations/schema";
import { entityGrants } from "../../core/permissions/schema";
import { readableCondition } from "../../core/permissions/visibility";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import {
  entities,
  entityActivity,
  messagingParticipants,
  messagingMessages,
  userAgents,
} from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { rejection } from "../../testing/rejection";
import { listActivity } from "../activity/activity";
import { createContextService } from "../context/service";
import { notifications } from "./schema";
import { createFeedRepository, createFeedService } from "./service";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const feed = (userId: string) => createFeedService(f.db, { userId, organizationId: f.orgA });
const activity = async (userId: string, entityId: string, limit?: number) =>
  (await (await f.forSession(userId)).activity.list(entityId, { limit })).items;

function recordNotice(
  entityId: string,
  eventKey: string,
  values: Partial<typeof notifications.$inferInsert> = {},
): typeof notifications.$inferInsert {
  return {
    organizationId: f.orgA,
    recipientActorEntityId: f.bob,
    kind: "assignment",
    entityId,
    eventKey,
    groupKey: `entity:${entityId}`,
    ...values,
  };
}

test("removing a project grant reports remaining workspace access and keeps task notifications visible", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch", audience: "workspace_view" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Plan",
    assigneeActorEntityId: f.bob,
  });
  await alice.projects.share(project.entityId, f.bob, "edit");
  await alice.projects.revoke(project.entityId, f.bob);
  const items = await feed("bob").list();
  expect(items[0]).toMatchObject({
    kind: "access_changed",
    accessLevel: "view",
    entityId: project.entityId,
  });
  expect(items.some((item) => item.kind === "assignment" && item.entityId === task.entityId)).toBe(
    true,
  );
  expect(items.some((item) => item.kind === "access_removed")).toBe(false);
});

test("type filters match underlying events before paging and show the matching preview", async () => {
  const { chat, channel } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const root = await bob.sendMessage(channel.id, "Design review");
  await chat.sendMessage(channel.id, `@[person:${f.bob}] Review the navigation`, root.id);
  await chat.sendMessage(channel.id, "Newest reply without a mention", root.id);
  const newer = await bob.sendMessage(channel.id, "A newer thread");
  await chat.sendMessage(channel.id, "An unrelated reply", newer.id);
  const service = feed("bob");
  const mentions = await service.groups({ limit: 1, filter: "all", kinds: "mention" });
  expect(mentions.items).toHaveLength(1);
  expect(mentions.items[0]).toMatchObject({
    kind: "mention",
    count: 1,
    unreadCount: 1,
    mixedKinds: false,
  });
  expect(mentions.items[0]!.excerpt).toContain("Review the navigation");
  const details = await service.groupEvents({
    groupKey: mentions.items[0]!.groupKey,
    limit: 20,
    kinds: "mention",
  });
  expect(details.items.map((item) => item.kind)).toEqual(["mention"]);
  const both = await service.groups({ limit: 20, filter: "unread", kinds: "mention,reply" });
  expect(both.items.map((item) => item.kind)).toEqual(["reply", "reply"]);
  expect(both.items.find((item) => item.groupKey === `thread:${root.id}`)).toMatchObject({
    count: 2,
    unreadCount: 2,
  });
  await service.markAllRead();
  expect((await service.groups({ limit: 1, filter: "unread", kinds: "mention" })).items).toEqual(
    [],
  );
  expect((await service.groups({ limit: 1, filter: "read", kinds: "mention" })).items).toHaveLength(
    1,
  );
});

test("joined notification projections show agent avatars to every recipient", async () => {
  const { alice, project } = await setup();
  const agent = await ownedAgent(f);
  const avatar = "131005";
  await f.db.update(userAgents).set({ avatarCode: avatar }).where(eq(userAgents.id, agent.agentId));
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Agent work" });
  const [event] = await f.db
    .insert(entityActivity)
    .values({
      organizationId: f.orgA,
      entityId: task.entityId,
      entityType: "task",
      actorEntityId: agent.actorId,
      action: "assignee_changed",
    })
    .returning();
  await f.db.insert(notifications).values(
    [f.alice, f.bob].map((recipientActorEntityId) =>
      recordNotice(task.entityId, event!.id, {
        recipientActorEntityId,
        activityId: event!.id,
        actorOrganizationId: f.orgA,
        actorEntityId: agent.actorId,
      }),
    ),
  );
  const shown = { actorName: "Research", actorImage: null, actorAvatar: avatar };
  for (const userId of ["alice", "bob"])
    expect((await feed(userId).list())[0]).toMatchObject(shown);
});

test("a removed notification cursor restarts only the viewer's authorized feed", async () => {
  const { chat, channel } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com"]);
  await chat.sendMessage(channel.id, `@[person:${f.bob}] first`);
  await chat.sendMessage(channel.id, `@[person:${f.bob}] second`);
  const service = feed("bob");
  const first = (await service.list(undefined, { limit: 1 }))[0]!;
  await f.db.delete(notifications).where(eq(notifications.id, first.id));
  const remaining = await service.list(first.id);
  expect(remaining).toHaveLength(1);
  expect(remaining[0]!.id).not.toBe(first.id);
  expect(await feed("alice").list(first.id)).toEqual([]);
});

test("group pages count complete threads, page groups, and keep concurrent arrivals unread", async () => {
  const { chat, channel } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const root = await bob.sendMessage(channel.id, "First thread");
  for (let index = 0; index < 3; index++)
    await chat.sendMessage(channel.id, `Reply ${index}`, root.id);
  const second = await bob.sendMessage(channel.id, "Second thread");
  await chat.sendMessage(channel.id, "Other reply", second.id);
  const service = feed("bob");
  const first = await service.groups({ limit: 1, filter: "all" });
  expect(first.items).toHaveLength(1);
  expect(first.items[0]).toMatchObject({
    groupKey: `thread:${second.id}`,
    count: 1,
    unreadCount: 1,
  });
  const next = await service.groups({ limit: 1, filter: "all", after: first.nextCursor! });
  expect(next.items[0]).toMatchObject({
    groupKey: `thread:${root.id}`,
    count: 3,
    unreadCount: 3,
    otherActorCount: 0,
  });
  expect(next.nextCursor).toBeNull();
  const group = next.items[0]!;
  const details = await service.groupEvents({ groupKey: group.groupKey, limit: 2 });
  expect(details.items).toHaveLength(2);
  const older = await service.groupEvents({
    groupKey: group.groupKey,
    limit: 2,
    after: details.nextCursor!,
  });
  expect(older.items).toHaveLength(1);
  expect(new Set([...details.items, ...older.items].map((item) => item.id)).size).toBe(3);
  await chat.sendMessage(channel.id, "Concurrent arrival", root.id);
  await service.markGroupRead({ groupKey: group.groupKey, through: group.newestCursor });
  const unread = await service.groups({ limit: 20, filter: "unread" });
  expect(unread.items.find((item) => item.groupKey === group.groupKey)).toMatchObject({
    count: 4,
    unreadCount: 1,
  });
  expect(await service.hasUnread()).toBe(true);
  await service.markAllRead();
  expect(await service.hasUnread()).toBe(false);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(eq(messagingParticipants.actorEntityId, f.bob));
  expect((await service.groups({ limit: 20, filter: "all" })).items).toEqual([]);
  expect((await service.groupEvents({ groupKey: group.groupKey, limit: 20 })).items).toEqual([]);
  expect(
    await rejection(
      service.markGroupRead({ groupKey: group.groupKey, through: group.newestCursor }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("marking a thread group read reads the thread through its newest marked reply, never the timeline", async () => {
  const { chat, channel } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const root = await bob.sendMessage(channel.id, "Thread");
  await chat.sendMessage(channel.id, "Timeline message");
  await chat.sendMessage(channel.id, "Reply 1", root.id);
  await chat.sendMessage(channel.id, "Reply 2", root.id);
  const counts = async () =>
    (await bob.unreadCounts()).find((row) => row.conversationId === channel.id);
  const before = await counts();
  expect(before?.unreadReplyThreadIds).toEqual([root.id, root.id]);
  const group = (await feed("bob").groups({ limit: 20, filter: "unread" })).items.find(
    (item) => item.groupKey === `thread:${root.id}`,
  )!;
  await chat.sendMessage(channel.id, "Concurrent arrival", root.id);
  const marked = await commit(f.db, (tx) =>
    createFeedService(tx, { userId: "bob", organizationId: f.orgA }).markGroupRead({
      groupKey: group.groupKey,
      through: group.newestCursor,
    }),
  );
  expect(marked.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "messaging",
    scope: "read",
  });
  expect(marked.hints).toContainEqual({
    audience: realtimeKeys.user("bob"),
    domain: "notifications",
    scope: "read",
    conversationId: channel.id,
  });
  expect(marked.hints).toContainEqual(attentionHint("bob", f.orgA));
  const after = await counts();
  expect(after).toMatchObject({
    unreadReplyThreadIds: [root.id],
    unreadCount: before!.unreadCount - 1,
    firstUnreadMessageId: before!.firstUnreadMessageId,
  });
});

test("marking a single group read keeps unrelated alerts out of the shared eligibility set", async () => {
  const { alice, project } = await setup();
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Selected" });
  const other = await alice.tasks.create({ projectEntityId: project.entityId, title: "Other" });
  await f.db.delete(notifications);
  await f.db.insert(notifications).values(
    Array.from({ length: 101 }, (_, i) => {
      const entityId = i ? other.entityId : task.entityId;
      return recordNotice(entityId, `notice-${i}`, {
        recipientActorEntityId: f.alice,
      });
    }),
  );
  const group = (await feed("alice").groups({ filter: "all", limit: 2 })).items.find(
    (item) => item.entityId === task.entityId,
  )!;
  const recorded = recordQueries();
  await createFeedService(recorded.db, { userId: "alice", organizationId: f.orgA }).markGroupRead({
    groupKey: group.groupKey,
    through: group.newestCursor,
  });
  const remaining = await feed("alice").groups({ filter: "unread", limit: 2 });
  expect(remaining.items.map((item) => [item.entityId, item.unreadCount])).toEqual([
    [other.entityId, 100],
  ]);
  // Repeat the now-idempotent update to measure both consumers of the eligible rows.
  const index = recorded.queries.findIndex((query) => query.includes('UPDATE "notifications"'));
  const plan = await explainAnalyze(recorded.queries[index]!, recorded.parameters[index]!);
  expect(
    rowsVisited(
      plan,
      (node) => node["Node Type"] === "CTE Scan" && !!node.Alias?.startsWith("eligible"),
    ),
    JSON.stringify(plan),
  ).toBeLessThanOrEqual(2);
});

test("work groups use entity identity, page tied timestamps after a deleted anchor, and check current access", async () => {
  const { alice, project } = await setup();
  const tasks = await Promise.all(
    ["First", "Second", "Third"].map((title) =>
      alice.tasks.create({ projectEntityId: project.entityId, title }),
    ),
  );
  await f.db.delete(notifications);
  const ids = tasks.map(
    (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  );
  await f.db.insert(notifications).values(
    tasks.map((task, index) =>
      recordNotice(task.entityId, `group-task-${index}`, {
        id: ids[index]!,
        createdAt: new Date("2026-11-10T10:00:00Z"),
        readAt: index === 0 ? new Date() : null,
      }),
    ),
  );
  const service = feed("bob");
  const first = await service.groups({ limit: 1, filter: "all" });
  expect(first.items[0]).toMatchObject({ groupKey: `entity:${tasks[2]!.entityId}`, count: 1 });
  await f.db.delete(notifications).where(eq(notifications.id, first.items[0]!.id));
  const second = await service.groups({ limit: 1, filter: "all", after: first.nextCursor! });
  expect(second.items[0]).toMatchObject({ entityId: tasks[1]!.entityId });
  const last = await service.groups({ limit: 1, filter: "all", after: second.nextCursor! });
  expect(last.items[0]).toMatchObject({ entityId: tasks[0]!.entityId, unreadCount: 0 });
  expect(last.nextCursor).toBeNull();
  expect(
    (await service.groups({ limit: 20, filter: "unread" })).items.map((item) => item.entityId),
  ).toEqual([tasks[1]!.entityId]);
  for (const entityId of [tasks[1]!.entityId, project.entityId]) {
    await f.db
      .update(entities)
      .set({ deletedAt: new Date() })
      .where(eq(entities.entityId, entityId));
    expect(await service.hasUnread()).toBe(false);
    await f.db.update(entities).set({ deletedAt: null }).where(eq(entities.entityId, entityId));
  }
  expect(await service.hasUnread()).toBe(true);
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await service.hasUnread()).toBe(true);
  expect((await service.groups({ limit: 20, filter: "all" })).items).toMatchObject([
    { kind: "access_removed", entityId: null, entityType: null },
  ]);
  expect(
    (await service.groupEvents({ groupKey: first.items[0]!.groupKey, limit: 20 })).items,
  ).toEqual([]);
  expect(
    await rejection(
      service.markGroupRead({
        groupKey: second.items[0]!.groupKey,
        through: second.items[0]!.newestCursor,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("the unread indicator ignores readable targets that the feed cannot show", async () => {
  await f.db.delete(notifications);
  await f.db.insert(notifications).values(
    recordNotice(f.alice, "actor-mention", {
      recipientActorEntityId: f.alice,
      kind: "mention",
    }),
  );
  const service = feed("alice");
  expect(await service.list()).toEqual([]);
  expect((await service.groups({ limit: 20, filter: "all" })).items).toEqual([]);
  expect(await service.hasUnread()).toBe(false);
});

test("the unread indicator includes readable records outside tasks when the feed can show them", async () => {
  const contact = await f.forActor(f.alice).contacts.create({ displayName: "Buyer" });
  await f.db.delete(notifications);
  await f.db.insert(notifications).values(
    recordNotice(contact.entityId, "contact-mention", {
      recipientActorEntityId: f.alice,
      kind: "mention",
    }),
  );
  const service = feed("alice");
  expect(await service.list()).toMatchObject([
    { entityId: contact.entityId, entityType: "contact", title: "Buyer" },
  ]);
  expect((await service.groups({ limit: 20, filter: "unread" })).items).toMatchObject([
    { entityId: contact.entityId, unreadCount: 1 },
  ]);
  expect(await service.hasUnread()).toBe(true);
});

for (const lost of ["grant", "app", "task", "container"] as const)
  test(`feed visibility matches shared access after losing ${lost}, while member-shared records stay visible`, async () => {
    const { alice, project } = await setup();
    await alice.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.bob,
      level: "view",
    });
    const task = await alice.tasks.create({
      projectEntityId: project.entityId,
      title: "Project task",
    });
    const contact = await alice.contacts.create({ displayName: "Workspace contact" });
    await f.db.delete(notifications);
    await f.db
      .insert(notifications)
      .values(
        [task, contact].map(({ entityId }) =>
          recordNotice(entityId, `visibility-${entityId}`, { kind: "mention" }),
        ),
      );
    const service = feed("bob");
    expect(new Set((await service.list()).map((item) => item.entityId))).toEqual(
      new Set([task.entityId, contact.entityId]),
    );
    if (lost === "grant")
      await f.db
        .delete(entityGrants)
        .where(
          and(eq(entityGrants.entityId, project.entityId), eq(entityGrants.actorEntityId, f.bob)),
        );
    else if (lost === "app")
      await f.db
        .update(organizationApps)
        .set({ enabled: false })
        .where(
          and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")),
        );
    else
      await f.db
        .update(entities)
        .set({ deletedAt: new Date() })
        .where(eq(entities.entityId, lost === "task" ? task.entityId : project.entityId));

    const shared = await f.db
      .select({ id: entities.entityId })
      .from(entities)
      .where(
        and(
          sql`${entities.entityId} IN (${task.entityId}::uuid, ${contact.entityId}::uuid)`,
          readableCondition({ organizationId: f.orgA, actorEntityId: f.bob }, entities.entityId),
        ),
      );
    expect(shared).toEqual([{ id: contact.entityId }]);
    expect((await service.list()).map((item) => item.entityId)).toEqual([contact.entityId]);
    expect(
      (await service.groups({ limit: 20, filter: "unread" })).items.map((item) => item.entityId),
    ).toEqual([contact.entityId]);
    expect(
      (await service.groupEvents({ groupKey: `entity:${task.entityId}`, limit: 20 })).items,
    ).toEqual([]);
    expect(await service.hasUnread()).toBe(true);
    await service.markEntityRead(contact.entityId);
    expect(await service.hasUnread()).toBe(false);
  });

test("groups retain microsecond boundaries and mixed read history and do not enrich the unread indicator", async () => {
  const { chat, channel } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com", "outside@example.com"]);
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const partner = createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  });
  const root = await bob.sendMessage(channel.id, "Thread root");
  const first = await chat.sendMessage(channel.id, "First", root.id);
  const second = await partner.sendMessage(channel.id, "Second", root.id);
  await f.db
    .update(notifications)
    .set({ createdAt: sql`'2026-11-10T10:00:00.000001Z'::timestamptz` })
    .where(eq(notifications.messageId, first.id));
  await f.db
    .update(notifications)
    .set({ createdAt: sql`'2026-11-10T10:00:00.000002Z'::timestamptz`, kind: "mention" })
    .where(eq(notifications.messageId, second.id));
  const { db, queries } = recordQueries();
  const service = createFeedService(db, { userId: "bob", organizationId: f.orgA });
  const grouped = await service.groups({ limit: 20, filter: "all" });
  expect(grouped.items[0]).toMatchObject({
    groupKey: `thread:${root.id}`,
    count: 2,
    otherActorCount: 1,
    mixedKinds: true,
    messageId: second.id,
  });
  const events = await service.groupEvents({ groupKey: grouped.items[0]!.groupKey, limit: 1 });
  expect(events.items[0]!.messageId).toBe(second.id);
  const older = await service.groupEvents({
    groupKey: grouped.items[0]!.groupKey,
    limit: 1,
    after: events.nextCursor!,
  });
  expect(older.items[0]!.messageId).toBe(first.id);
  await service.markGroupRead({
    groupKey: grouped.items[0]!.groupKey,
    through: older.items[0]!.eventCursor,
  });
  const unread = await service.groups({ limit: 20, filter: "unread" });
  expect(unread.items[0]).toMatchObject({ count: 2, unreadCount: 1, messageId: second.id });
  queries.length = 0;
  expect(await service.hasUnread()).toBe(true);
  expect(
    queries.some((query) => query.includes('"body"') || query.includes('"notice_actor"')),
  ).toBe(false);
  const otherWorkspace = createFeedService(db, { userId: "outsider", organizationId: f.orgB });
  expect(
    (await otherWorkspace.groups({ limit: 20, filter: "all" })).items.every(
      (item) => item.messageId !== second.id,
    ),
  ).toBe(true);
  expect(
    await rejection(
      otherWorkspace.markGroupRead({
        groupKey: `thread:${root.id}`,
        through: grouped.items[0]!.newestCursor,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("notification pages scan past inaccessible targets and filter unread before pagination", async () => {
  const { alice, project } = await setup();
  const hidden = await alice.tasks.create({ projectEntityId: project.entityId, title: "Hidden" });
  const visible = await alice.tasks.create({ projectEntityId: project.entityId, title: "Visible" });
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, hidden.entityId));
  await f.db.insert(notifications).values(
    Array.from({ length: 125 }, (_, index) => {
      const entityId = index < 100 ? hidden.entityId : visible.entityId;
      return recordNotice(entityId, `page-${index}`, {
        createdAt: new Date(1800000000000 - index * 1000),
        readAt: index === 100 ? new Date() : null,
      });
    }),
  );
  const service = feed("bob");
  const first = await service.list(undefined, { limit: 21, unread: true });
  expect(first).toHaveLength(21);
  expect(first.every((item) => item.title === "Visible" && item.readAt === null)).toBe(true);
  const rest = await service.list(first[19]!.id, { limit: 21, unread: true });
  expect(rest).toHaveLength(4);
  expect(rest[0]!.id).toBe(first[20]!.id);
  expect(new Set([...first.slice(0, 20), ...rest].map((item) => item.id)).size).toBe(24);
});

test("feed queries stay bounded as targets grow without changing page order", async () => {
  const { alice, project, chat, channel } = await setup();
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "First" });
  const other = await alice.tasks.create({ projectEntityId: project.entityId, title: "Second" });
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const message = await chat.sendMessage(channel.id, "Source");
  const secondMessage = await chat.sendMessage(channel.id, "Second source");
  const { db, queries } = recordQueries();
  const service = createFeedService(db, { userId: "bob", organizationId: f.orgA });
  const insert = async (ids: string[], messageIds: string[] = []) => {
    await f.db.delete(notifications);
    await f.db.insert(notifications).values([
      ...ids.map((entityId, index) =>
        recordNotice(entityId, `work-${index}`, {
          createdAt: new Date(1800000000000 - index * 1000),
        }),
      ),
      ...messageIds.map<typeof notifications.$inferInsert>((messageId, index) => ({
        organizationId: f.orgA,
        recipientActorEntityId: f.bob,
        kind: "mention",
        messageId,
        eventKey: `message-${index}`,
        groupKey: `thread:${messageId}`,
        createdAt: new Date(1800000000500 - index * 1000),
      })),
    ]);
  };
  const read = async () => {
    queries.length = 0;
    const result = await service.list();
    return { result, statements: queries.length };
  };
  await insert([task.entityId]);
  const single = await read();
  expect(single.result.map((row) => row.title)).toEqual(["First"]);
  const reader = feed("bob");
  await readBaseline("feed, one task notification", () => reader.list(), single.result);
  await insert(Array.from({ length: 100 }, () => task.entityId));
  const repeated = await read();
  expect(repeated.result).toHaveLength(100);
  expect(repeated.result.every((row) => row.title === "First")).toBe(true);
  expect(repeated.statements).toBeLessThanOrEqual(single.statements);
  await readBaseline("feed, 100 notifications for one task", () => reader.list(), repeated.result);
  const distinct = [];
  for (let index = 0; index < 4; index++)
    distinct.push(
      await alice.tasks.create({ projectEntityId: project.entityId, title: `Distinct ${index}` }),
    );
  await insert(distinct.map((row) => row.entityId));
  const distinctPage = await read();
  expect(distinctPage.statements).toBeLessThanOrEqual(single.statements);
  expect(distinctPage.result.map((row) => row.title)).toEqual(distinct.map((row) => row.title));
  await insert(
    [],
    Array.from({ length: 100 }, () => message.id),
  );
  const repeatedMessages = await read();
  expect(repeatedMessages.result).toHaveLength(100);
  expect(repeatedMessages.statements).toBeLessThanOrEqual(single.statements);
  await insert([task.entityId, other.entityId, project.entityId], [message.id, secondMessage.id]);
  const mixed = await read();
  expect(mixed.statements).toBeLessThanOrEqual(single.statements);
  expect(mixed.result.map((row) => row.title)).toEqual([
    "You were mentioned",
    "First",
    "You were mentioned",
    "Second",
    "Shared work",
  ]);
  const next = await service.list(mixed.result[1]!.id);
  expect(next.map((row) => row.id)).toEqual(mixed.result.slice(2).map((row) => row.id));
  await f.db.delete(messagingParticipants).where(eq(messagingParticipants.actorEntityId, f.bob));
  expect((await service.list()).map((row) => row.title)).toEqual([
    "First",
    "Second",
    "Shared work",
  ]);
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await service.list()).toMatchObject([{ kind: "access_removed", entityId: null }]);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await f.db.delete(notifications).where(eq(notifications.kind, "access_removed"));
  await f.db.delete(notifications).where(eq(notifications.kind, "access_granted"));
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, task.entityId));
  expect((await service.list()).map((row) => row.title)).toEqual(["Second", "Shared work"]);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, project.entityId));
  expect(await service.list()).toEqual([]);
});

test("partner feeds use the selected workspace and current conversation access, not historical notices", async () => {
  const { chat, channel } = await setup();
  await chat.addMembers(channel.id, ["outside@example.com"]);
  const root = await createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  }).sendMessage(channel.id, "Partner root");
  const reply = await chat.sendMessage(channel.id, "Reply", root.id);
  const partner = createFeedService(f.db, { userId: "outsider", organizationId: f.orgB });
  expect(await partner.list()).toMatchObject([{ messageId: reply.id, conversationId: channel.id }]);
  await f.db.insert(member).values({ id: "outside-a", userId: "outsider", organizationId: f.orgA });
  const outsiderA = await ensureHumanActor(f.db, {
    userId: "outsider",
    organizationId: f.orgA,
  });
  expect(await feed("outsider").list()).toEqual([]);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(eq(messagingParticipants.actorEntityId, f.outsider));
  await f.db.insert(messagingParticipants).values({
    conversationId: channel.id,
    organizationId: f.orgA,
    actorEntityId: outsiderA.entityId,
    actorType: "human",
  });
  expect(await partner.list()).toEqual([]);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, reply.id)),
  ).toHaveLength(1);
  await f.db.delete(messagingMessages).where(eq(messagingMessages.id, reply.id));
  expect(await partner.list()).toEqual([]);
});

test("feed fills readable pages and keeps tied timestamp ID order across hidden targets", async () => {
  const { alice, project } = await setup();
  const hiddenProject = await alice.projects.create({ name: "Hidden" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Visible" });
  const timestamp = new Date("2026-01-01T00:00:00Z");
  await f.db.insert(notifications).values(
    Array.from({ length: 101 }, (_, index) => {
      const entityId =
        index === 0 || index === 100 || index === 99 ? task.entityId : hiddenProject.entityId;
      return recordNotice(entityId, `page-${index}`, {
        id: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
        createdAt: timestamp,
      });
    }),
  );
  const page = await feed("bob").list();
  expect(page.map((row) => row.id)).toEqual([
    "00000000-0000-4000-8000-000000000100",
    "00000000-0000-4000-8000-000000000099",
    "00000000-0000-4000-8000-000000000000",
  ]);
  expect(await feed("bob").list(page[1]!.id)).toMatchObject([
    { id: "00000000-0000-4000-8000-000000000000" },
  ]);
});

test("activity filters repeated and distinct message sources in its one query and rechecks them after removal", async () => {
  const { alice, project, chat, channel } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const sources = [
    await chat.sendMessage(channel.id, "One"),
    await chat.sendMessage(channel.id, "Two"),
  ];
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Work" });
  await f.db.insert(entityActivity).values(
    Array.from({ length: 90 }, (_, index) => ({
      organizationId: f.orgA,
      entityId: task.entityId,
      entityType: "task" as const,
      actorEntityId: f.alice,
      action: "discussion_linked" as const,
      conversationId: channel.id,
      messageId: sources[index % 2]!.id,
    })),
  );
  const { db, queries } = recordQueries();
  const bob = new RepositoryContext(db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
    userId: "bob",
  });
  expect((await listActivity(bob, task.entityId, { limit: 100 })).items).toHaveLength(91);
  expect(queries.filter((query) => query.includes('from "entity_activity"'))).toHaveLength(1);
  await f.db.delete(messagingParticipants).where(eq(messagingParticipants.actorEntityId, f.bob));
  expect((await activity("bob", task.entityId)).map((row) => row.action)).toEqual(["created"]);
});
async function setup() {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared work" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  // These cases exercise message and assignment history, not the fixture's initial sharing.
  await f.db.delete(notifications);
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  return { alice, project, chat, channel };
}

test("assignment notifications exclude self and unchanged assignments; read state is recipient-owned and revocation hides content", async () => {
  const { alice, project } = await setup();
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: f.bob,
  });
  expect(await feed("alice").list()).toEqual([]);
  const [notice] = await feed("bob").list();
  expect(notice).toMatchObject({
    title: "Ship",
    kind: "assignment",
    entityId: task.entityId,
    readAt: null,
  });
  await feed("alice").markEntityRead(task.entityId);
  expect((await feed("bob").list())[0]!.readAt).toBeNull();
  await feed("bob").markEntityRead(task.entityId);
  expect((await feed("bob").list())[0]!.readAt).not.toBeNull();
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: f.bob, title: "Ship" });
  expect(await feed("bob").list()).toHaveLength(1);
  expect((await activity("bob", task.entityId)).map((event) => event.action)).toEqual(["created"]);
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await feed("bob").list()).toMatchObject([{ kind: "access_removed", entityId: null }]);
});

test("mentions notify accessible recipients once, reply notifications are deduplicated, and invalid references roll back sends", async () => {
  const { chat, channel, project } = await setup();
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const root = await chat.sendMessage(
    channel.id,
    `Hello @[person:${f.bob}]`,
    undefined,
    crypto.randomUUID(),
  );
  expect(await feed("bob").list()).toMatchObject([{ kind: "mention", messageId: root.id }]);
  const requestId = crypto.randomUUID();
  const bobChat = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  const reply = await bobChat.sendMessage(channel.id, "Reply", root.id, requestId);
  await bobChat.sendMessage(channel.id, "Reply", root.id, requestId);
  expect(await feed("alice").list()).toMatchObject([
    { kind: "reply", messageId: reply.id, title: "New thread reply" },
  ]);
  const before = await chat.listMessages(channel.id);
  expect(
    await rejection(chat.sendMessage(channel.id, `Bad @[person:${f.outsider}]`)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(chat.sendMessage(channel.id, `Bad @[task:${project.entityId}]`)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await chat.listMessages(channel.id)).toEqual(before);
});

test("notices name the actor and place, and excerpts name only references the recipient can open", async () => {
  const { alice, project, chat, channel } = await setup();
  const image = `/api/v1/files/pictures/avatar/alice?v=${crypto.randomUUID()}`;
  await f.db.update(user).set({ image }).where(eq(user.id, "alice"));
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const hiddenProject = await alice.projects.create({ name: "Hidden" });
  const secret = await alice.tasks.create({
    projectEntityId: hiddenProject.entityId,
    title: "Secret plan",
  });
  const shared = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: f.bob,
  });
  const message = await chat.sendMessage(
    channel.id,
    `@[person:${f.bob}] see **@[task:${secret.entityId}]** and @[task:${shared.entityId}]`,
  );
  const [mention, assignment] = await feed("bob").list();
  expect(mention).toMatchObject({
    kind: "mention",
    messageId: message.id,
    actorName: "Alice",
    actorImage: image,
    source: { kind: "channel", name: "Private", private: true },
    excerpt: "@Bob see a task and Ship",
  });
  expect(assignment).toMatchObject({
    kind: "assignment",
    entityId: shared.entityId,
    actorName: "Alice",
    actorImage: image,
    source: { kind: "record", name: "Task" },
    excerpt: null,
  });
  const recording = recordQueries();
  const recordedFeed = createFeedService(recording.db, { userId: "bob", organizationId: f.orgA });
  await recordedFeed.list();
  const reader = new RepositoryContext(recording.db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
  });
  expect((await listActivity(reader, shared.entityId)).items[0]?.actor).toEqual({
    type: "human",
    displayName: "Alice",
    image,
  });
  const projections = recording.queries.filter(
    (query) => query.includes('from "notifications"') || query.includes('from "entity_activity"'),
  );
  expect(projections).toHaveLength(2);
  for (const query of projections) {
    expect(query).toContain('left join "user_agents"');
    expect(query).toContain('left join "member"');
    expect(query).not.toMatch(/dn_user|dn_agent|picture_user|picture_agent|picture_member/);
  }
  expect(projections.find((query) => query.includes('from "notifications"'))).toContain(
    'left join "entities" "notice_entity"',
  );
});

test("message, task discussion and project actor pictures use existing reads and reflect picture changes", async () => {
  const { alice, project, chat, channel } = await setup();
  const image = `/api/v1/files/pictures/avatar/alice?v=${crypto.randomUUID()}`;
  await f.db.update(user).set({ image }).where(eq(user.id, "alice"));
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Pictures" });
  const conversationId = await alice.tasks.ensureDiscussion(task.entityId);
  await chat.sendMessage(conversationId, "Discussion message");
  const message = await chat.sendMessage(channel.id, `See @[task:${task.entityId}]`);
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  expect((await chat.listMessages(channel.id))[0]).toMatchObject({ authorImage: image });
  expect((await context.messageTarget(channel.id, message.id)).message).toMatchObject({
    authorImage: image,
  });
  expect((await context.related(project.entityId)).messages!.items[0]).toMatchObject({
    authorImage: image,
  });
  expect((await chat.listMessages(conversationId))[0]).toMatchObject({
    authorImage: image,
  });
  const detail = await alice.projects.getDetail(project.entityId);
  expect(detail.actors.find((actor) => actor.entityId === f.alice)).toMatchObject({ image });
  expect(detail.members.find((actor) => actor.actorEntityId === f.alice)).toMatchObject({ image });
  await f.db.update(user).set({ image: null }).where(eq(user.id, "alice"));
  expect((await chat.listMessages(channel.id))[0]).toMatchObject({ authorImage: null });
});

test("private source activity is filtered independently from ordinary task activity", async () => {
  const { project, chat, channel } = await setup();
  const source = await chat.sendMessage(channel.id, "Private evidence");
  const task = await createContextService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: source.id,
    projectEntityId: project.entityId,
    title: "Work",
  });
  const events = await activity("alice", task.entityId);
  expect(events.find((event) => event.action === "created_from_message")?.source).toEqual({
    messageId: source.id,
    conversationId: channel.id,
    threadId: null,
    conversationName: "Private",
  });
  expect(events.find((event) => event.action === "created")?.source).toBeUndefined();
  expect((await activity("bob", task.entityId)).map((event) => event.action)).toEqual(["created"]);
});

test("mark all read clears settled-thread mentions and message badges without reading later replies", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "Done");
  const reply = await alice.sendMessage(dm.id, `@[person:${f.bob}] Check this`, root.id);
  await alice.settleMessage(root.id);
  expect(await feed("bob").hasUnread()).toBe(true);
  await feed("bob").markAllRead();
  expect(await feed("bob").hasUnread()).toBe(false);
  expect(await bob.unreadCounts()).toEqual([]);
  expect(await bob.unreadMessageIds()).toEqual([]);
  const [notice] = await f.db
    .select()
    .from(notifications)
    .where(eq(notifications.messageId, reply.id));
  expect(notice!.readAt).toBeInstanceOf(Date);
  await alice.reopenMessage(root.id);
  const later = await alice.sendMessage(dm.id, "New reply", root.id);
  expect(await bob.unreadMessageIds()).toEqual([later.id]);
});

test("mark all read covers more than one page, preserves read timestamps, and isolates recipients and workspaces", async () => {
  const { alice, project } = await setup();
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Shared task",
  });
  const outside = f.forActor(f.outsider, f.orgB);
  const outsideProject = await outside.projects.create({ name: "Other workspace" });
  const outsideTask = await outside.tasks.create({
    projectEntityId: outsideProject.entityId,
    title: "Private",
  });
  const readAt = new Date("2026-01-01T00:00:00Z");
  await f.db.insert(notifications).values([
    ...Array.from({ length: 105 }, (_, index) =>
      recordNotice(task.entityId, `bulk-${index}`, {
        readAt: index === 0 ? readAt : null,
      }),
    ),
    recordNotice(task.entityId, "alice-unread", {
      recipientActorEntityId: f.alice,
    }),
    recordNotice(outsideTask.entityId, "outside-unread", {
      organizationId: f.orgB,
      recipientActorEntityId: f.outsider,
    }),
  ]);
  await feed("bob").markAllRead();
  const rows = await f.db.select().from(notifications);
  const mine = rows.filter((row) => row.recipientActorEntityId === f.bob);
  expect(mine).toHaveLength(105);
  expect(mine.every((row) => row.readAt !== null)).toBe(true);
  expect(mine.find((row) => row.eventKey === "bulk-0")!.readAt).toEqual(readAt);
  expect(
    rows.filter((row) => row.recipientActorEntityId !== f.bob).map((row) => row.readAt),
  ).toEqual([null, null]);
  expect(await rejection(feed("outsider").markAllRead())).toBeInstanceOf(AccessDeniedError);
});

test.each(["all", "record", "group"] as const)(
  "read-only feed contexts reject %s read mutations without changing notifications",
  async (target) => {
    const { alice, project } = await setup();
    const task = await alice.tasks.create({
      projectEntityId: project.entityId,
      title: "Unread",
    });
    const [notice] = await f.db
      .insert(notifications)
      .values(recordNotice(task.entityId, "read-only"))
      .returning({ id: notifications.id });
    const scope = { userId: "bob", organizationId: f.orgA };
    const context = RepositoryContext.forRead(f.db, { ...scope, actorEntityId: f.bob });
    const repository = createFeedRepository(context, scope);
    const [group] = (await repository.groups({ filter: "unread", limit: 20 })).items;
    const mark = () => {
      switch (target) {
        case "all":
          return repository.markAllRead();
        case "record":
          return repository.markEntityRead(task.entityId);
        case "group":
          return repository.markGroupRead({
            groupKey: group!.groupKey,
            through: group!.newestCursor,
          });
      }
    };
    expect(await rejection(mark())).toMatchObject({
      message: "A read context cannot perform repository writes.",
    });
    const [unchanged] = await f.db
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(eq(notifications.id, notice!.id));
    expect(unchanged?.readAt).toBeNull();
  },
);

test("marking a record read reads only the caller's notifications for that record in this workspace", async () => {
  const { alice, project } = await setup();
  const [task, other] = await Promise.all(
    ["Opened", "Other"].map((title) =>
      alice.tasks.create({ projectEntityId: project.entityId, title }),
    ),
  );
  const outside = f.forActor(f.outsider, f.orgB);
  const outsideProject = await outside.projects.create({ name: "Other workspace" });
  const outsideTask = await outside.tasks.create({
    projectEntityId: outsideProject.entityId,
    title: "Private",
  });
  await f.db.insert(notifications).values([
    recordNotice(task!.entityId, "mine"),
    recordNotice(other!.entityId, "other-record"),
    recordNotice(task!.entityId, "other-recipient", { recipientActorEntityId: f.alice }),
    recordNotice(outsideTask.entityId, "other-workspace", {
      organizationId: f.orgB,
      recipientActorEntityId: f.outsider,
    }),
  ]);
  const mark = () =>
    commit(f.db, (tx) =>
      createFeedService(tx, { userId: "bob", organizationId: f.orgA }).markEntityRead(
        task!.entityId,
      ),
    );
  expect((await mark()).hints).toEqual([
    { audience: realtimeKeys.user("bob"), domain: "notifications", scope: "read" },
    attentionHint("bob", f.orgA),
  ]);
  const unread = (await f.db.select().from(notifications))
    .filter((row) => row.readAt === null)
    .map((row) => row.eventKey)
    .sort();
  expect(unread).toEqual(["other-recipient", "other-record", "other-workspace"]);
  expect((await mark()).hints).toEqual([]);
  await commit(f.db, (tx) =>
    createFeedService(tx, { userId: "bob", organizationId: f.orgA }).markEntityRead(
      outsideTask.entityId,
    ),
  );
  expect(
    (await f.db.select().from(notifications)).find((row) => row.eventKey === "other-workspace")
      ?.readAt,
  ).toBeNull();
});

test("notification and activity writes roll back with the task transaction", async () => {
  const { project } = await setup();
  expect(
    await rejection(
      f.forActor(f.alice).transaction(async (repos) => {
        await repos.tasks.create({
          projectEntityId: project.entityId,
          title: "Rollback",
          assigneeActorEntityId: f.bob,
        });
        throw new Error("abort");
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("abort") });
  expect(
    await f.db.select().from(notifications).where(eq(notifications.recipientActorEntityId, f.bob)),
  ).toEqual([]);
  expect(await f.forActor(f.alice).tasks.list(project.entityId)).toEqual([]);
});
