import type { NotificationGroupKey } from "@substrate/contracts/context/notification-groups";

import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { entityActivity } from "../activity/schema";
import { moveMessages } from "../messaging/messages/editing/message-moves";
import { messagingMessages } from "../messaging/schema";
import { notifications } from "./schema";
import { createFeedService } from "./service";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("one assignment group reads bounded activity rows even on a frequently edited task", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared work" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: f.bob,
  });
  await f.db.execute(sql`
    INSERT INTO entity_activity (organization_id, entity_id, entity_type, actor_entity_id, action)
    SELECT organization_id, entity_id, entity_type, actor_entity_id, action
    FROM entity_activity CROSS JOIN generate_series(1, 2000)
    WHERE entity_id = ${task.entityId}
  `);
  await f.db.execute(sql`ANALYZE ${entityActivity}`);
  const recorded = recordQueries();
  const feed = createFeedService(recorded.db, { userId: "bob", organizationId: f.orgA });
  const page = await feed.groups({ filter: "all", kinds: "assignment", limit: 10 });
  expect(page.items).toMatchObject([{ entityId: task.entityId, actorName: "Alice", count: 1 }]);
  let visited = 0;
  for (const [i, query] of recorded.queries.entries()) {
    if (!query.includes('"entity_activity"')) continue;
    expect(query).not.toContain("DISTINCT ON (group_key)");
    const plan = await explainAnalyze(query, recorded.parameters[i]!);
    visited += rowsVisited(plan, (node) => node["Relation Name"] === "entity_activity");
  }
  expect(visited).toBeGreaterThan(0);
  expect(visited).toBeLessThan(20);
});

test("unread and first-page all group reads stay bounded as read history grows", async () => {
  // DELETE and ordinary VACUUM retain index pages from earlier backlog and message fixtures.
  await f.db.execute(sql`VACUUM FULL ${notifications}, ${messagingMessages}`);
  const dm = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  const baseTime = "2026-01-01T00:00:00.000Z";
  const totalHistory = 4000;
  const unreadCount = 5;

  // Bulk-insert 4,000 read + 5 unread notifications (matching the 400:1 scale used by
  // retention-work.test.ts so full-table scans exceed index lookups regardless of ANALYZE jitter).
  await f.db.execute(sql`
    WITH made AS (
      INSERT INTO messaging_messages (
        author_organization_id, conversation_id, author_actor_entity_id, body, created_at
      )
      SELECT ${f.orgA}, ${dm.id}::uuid, ${f.alice}::uuid, 'Message ' || n,
        ${baseTime}::timestamptz + (n * interval '1 second')
      FROM generate_series(1, ${totalHistory + unreadCount}) n
      RETURNING id, created_at
    ), numbered AS (
      SELECT id, created_at, row_number() OVER (ORDER BY created_at) AS rn FROM made
    )
    INSERT INTO notifications (
      organization_id, recipient_actor_entity_id, kind, event_key, message_id, group_key,
      actor_organization_id, actor_entity_id, created_at, read_at
    )
    SELECT ${f.orgA}, ${f.bob}::uuid, 'message', 'msg:' || id::text, id, 'thread:' || id::text,
      ${f.orgA}, ${f.alice}::uuid, created_at,
      CASE WHEN rn <= ${totalHistory} THEN created_at + interval '500 milliseconds' END
    FROM numbered
  `);

  await f.db.execute(sql`VACUUM ANALYZE ${notifications}, ${messagingMessages}`);

  // 1. Unread filter uses notification_unread_idx and does not scan read history.
  const unreadRecorded = recordQueries();
  const unreadFeed = createFeedService(unreadRecorded.db, {
    userId: "bob",
    organizationId: f.orgA,
  });
  const unreadPage = await unreadFeed.groups({ filter: "unread", limit: 20 });
  expect(unreadPage.items).toHaveLength(unreadCount);
  expect(unreadPage.nextCursor).toBeNull();
  expect(unreadPage.items.every((item) => item.unreadCount === 1 && item.count === 1)).toBe(true);

  const unreadGroupIdx = unreadRecorded.queries.findIndex((q) => q.includes("unread_seeds"));
  expect(unreadGroupIdx).toBeGreaterThanOrEqual(0);
  const unreadPlan = await explainAnalyze(
    unreadRecorded.queries[unreadGroupIdx]!,
    unreadRecorded.parameters[unreadGroupIdx]!,
  );
  expect(rowsVisited(unreadPlan, (node) => node["Relation Name"] === "notifications")).toBeLessThan(
    100,
  );

  // 2. First-page "all" filter uses bounded recent window instead of grouping full history.
  const allRecorded = recordQueries();
  const allFeed = createFeedService(allRecorded.db, { userId: "bob", organizationId: f.orgA });
  const allPage = await allFeed.groups({ filter: "all", limit: 20 });
  expect(allPage.items).toHaveLength(20);
  expect(allPage.nextCursor).not.toBeNull();
  expect(allPage.items.slice(0, unreadCount).every((item) => item.unreadCount === 1)).toBe(true);
  expect(allPage.items.slice(unreadCount).every((item) => item.unreadCount === 0)).toBe(true);

  const allGroupIdx = allRecorded.queries.findIndex((q) => q.includes("recent_raw"));
  expect(allGroupIdx).toBeGreaterThanOrEqual(0);
  // Fast path succeeded without falling back to a second full-history grouping query.
  expect(allRecorded.queries.filter((q) => q.includes("DISTINCT ON (group_key)"))).toHaveLength(1);
  const allPlan = await explainAnalyze(
    allRecorded.queries[allGroupIdx]!,
    allRecorded.parameters[allGroupIdx]!,
  );
  expect(rowsVisited(allPlan, (node) => node["Relation Name"] === "notifications")).toBeLessThan(
    450,
  );
});

test("first-page all group reads fall back cleanly when one busy thread fills the recent window", async () => {
  const dm = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  const baseTime = new Date("2026-02-01T00:00:00.000Z").getTime();

  const messageFields = {
    id: messagingMessages.id,
    threadId: messagingMessages.threadId,
    createdAt: messagingMessages.createdAt,
  };
  const [olderRoot, busyRoot] = await f.db
    .insert(messagingMessages)
    .values([
      {
        authorOrganizationId: f.orgA,
        conversationId: dm.id,
        authorActorEntityId: f.alice,
        body: "Older group",
        createdAt: new Date(baseTime),
      },
      {
        authorOrganizationId: f.orgA,
        conversationId: dm.id,
        authorActorEntityId: f.alice,
        body: "Busy thread root",
        createdAt: new Date(baseTime + 1000),
      },
    ])
    .returning(messageFields);

  // 70 replies exceeds the 64-row fast-path window for limit=2, forcing fallback to find olderRoot.
  const replies = await f.db
    .insert(messagingMessages)
    .values(
      Array.from({ length: 70 }, (_, index) => ({
        authorOrganizationId: f.orgA,
        conversationId: dm.id,
        authorActorEntityId: f.alice,
        threadId: busyRoot!.id,
        body: `Reply ${index}`,
        createdAt: new Date(baseTime + (index + 2) * 1000),
      })),
    )
    .returning(messageFields);

  await f.db.insert(notifications).values(
    [olderRoot!, busyRoot!, ...replies].map((message): typeof notifications.$inferInsert => ({
      organizationId: f.orgA,
      recipientActorEntityId: f.bob,
      kind: message.threadId ? "reply" : "message",
      eventKey: `${message.threadId ? "reply" : "msg"}:${message.id}`,
      messageId: message.id,
      groupKey: `thread:${message.threadId ?? message.id}`,
      actorOrganizationId: f.orgA,
      actorEntityId: f.alice,
      createdAt: message.createdAt,
    })),
  );

  const feed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
  const page = await feed.groups({ filter: "all", limit: 2 });
  expect(page.items).toHaveLength(2);
  expect(page.nextCursor).toBeNull();
  expect(page.items[0]).toMatchObject({
    groupKey: `thread:${busyRoot!.id}`,
    count: 71,
    unreadCount: 71,
  });
  expect(page.items[1]).toMatchObject({
    groupKey: `thread:${olderRoot!.id}`,
    count: 1,
    unreadCount: 1,
  });
});

test("moving messages updates thread notification group keys without changing reactions", async () => {
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const target = await alice.sendMessage(dm.id, "Target thread");
  const moved = await alice.sendMessage(dm.id, "Standalone message");
  await f.messaging("bob").toggleReaction(moved.id, "👍");

  const identity = { userId: "alice", organizationId: f.orgA };
  const move = (input: Parameters<typeof moveMessages>[2]) =>
    f.db.transaction((tx) =>
      moveMessages(
        new RepositoryContext(tx, { ...identity, actorEntityId: f.alice }),
        identity,
        input,
      ),
    );
  await move({ messageIds: [moved.id], to: "thread", threadId: target.id });

  const bobFeed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
  const grouped = await bobFeed.groups({ filter: "all", limit: 10 });
  expect(grouped.items).toHaveLength(1);
  expect(grouped.items[0]).toMatchObject({
    groupKey: `thread:${target.id}`,
    count: 2,
    unreadCount: 2,
  });
  const [reactionNotice] = await f.db
    .select({ groupKey: notifications.groupKey })
    .from(notifications)
    .where(eq(notifications.kind, "reaction"));
  expect(reactionNotice?.groupKey).toBe(`reaction:${moved.id}:👍`);

  await move({ messageIds: [moved.id], to: "top_level" });
  const split = await bobFeed.groups({ filter: "all", limit: 10 });
  const expectedGroups: NotificationGroupKey[] = [`thread:${moved.id}`, `thread:${target.id}`];
  expect(split.items.map((item) => item.groupKey).sort()).toEqual(expectedGroups.sort());
});

test("Inbox clears a moved unread behind the thread read position and leaves later replies unread", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await bob.sendMessage(dm.id, "Destination");
  const moved = await alice.sendMessage(dm.id, "Still unread");
  const seen = await alice.sendMessage(dm.id, "Already read", root.id);
  await bob.markRead(dm.id, seen.id, { threadId: root.id });

  const identity = { userId: "alice", organizationId: f.orgA };
  await f.db.transaction((tx) =>
    moveMessages(new RepositoryContext(tx, { ...identity, actorEntityId: f.alice }), identity, {
      messageIds: [moved.id],
      to: "thread",
      threadId: root.id,
    }),
  );
  const feed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
  const [group] = (await feed.groups({ filter: "all", limit: 10 })).items;
  expect(group).toMatchObject({ groupKey: `thread:${root.id}`, unreadCount: 1 });
  expect(await bob.unreadMessageIds()).toEqual([moved.id]);

  const later = await alice.sendMessage(dm.id, "Arrived after opening Inbox", root.id);
  await feed.markGroupRead({ groupKey: group!.groupKey, through: group!.newestCursor });
  expect(await bob.unreadMessageIds()).toEqual([later.id]);
  expect(await bob.unreadCounts()).toMatchObject([{ conversationId: dm.id, badgeCount: 1 }]);
});
