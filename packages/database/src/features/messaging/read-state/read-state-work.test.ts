import { rootEntityValues } from "../../../core/entities/identity";
import { workspaceContext } from "../../../core/session/workspace";
import * as schema from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited, type PlanNode } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { messagingMessages } from "../schema";
import { createMessagingRepository } from "../service";
import { messagingReadPositions, messagingThreadReadPositions } from "./read-state.schema";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("promoting an old unread reply does not rescan the read timeline for its badge", async () => {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "Topic");
  const old = await alice.sendMessage(dm.id, "Unread reply", root.id);
  await f.db.execute(sql`
    INSERT INTO messaging_messages (conversation_id, author_organization_id, author_actor_entity_id, body)
    SELECT ${dm.id}, ${f.orgA}, ${f.alice}, 'History ' || i FROM generate_series(1, 4000) i
  `);
  const recent = await alice.sendMessage(dm.id, "Latest read");
  await bob.markRead(dm.id, recent.id);
  await alice.moveThread(old.id, dm.id);
  const latest = await alice.sendMessage(dm.id, "New unread");
  await f.db.execute(
    sql`ANALYZE messaging_messages, messaging_read_positions, messaging_read_exceptions`,
  );
  const scope = { userId: "bob", organizationId: f.orgA };
  const resolved = await workspaceContext(f.db, scope);
  const recorded = recordQueries();
  const reader = createMessagingRepository(recorded.db, scope, resolved);
  expect(await reader.unreadCounts(dm.id)).toMatchObject([
    { firstUnreadMessageId: old.id, unreadCount: 2, badgeCount: 2 },
  ]);
  expect(new Set(await reader.unreadMessageIds())).toEqual(new Set([old.id, latest.id]));
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  const visited = rowsVisited(plan, (node) => node["Relation Name"] === "messaging_messages");
  console.log(JSON.stringify({ promotedUnreadTimelineVisits: visited }));
  expect(visited).toBeLessThan(50);
});

function totalSharedBuffers(root: PlanNode) {
  return (root["Shared Hit Blocks"] ?? 0) + (root["Shared Read Blocks"] ?? 0);
}

test("unread replies scan messages once and look up thread read positions by actor without per-reply nested loops", async () => {
  // The buffer budget measures this fixture, including its indexes, after other large workloads.
  await f.db.execute(
    sql`VACUUM FULL messaging_messages, messaging_conversations, messaging_participants`,
  );
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");

  // Create extra actors in orgA so messaging_thread_read_positions has realistic multi-actor
  // selectivity (~4% for Bob across 2,400 rows, comparable to production multi-user orgs).
  const extraActors = Array.from({ length: 24 }, (_, i) => ({
    userId: `peer-${i}`,
    actorId: crypto.randomUUID(),
  }));
  await f.db.insert(schema.user).values(
    extraActors.map((a) => ({
      id: a.userId,
      name: a.userId,
      email: `${a.userId}@example.com`,
    })),
  );
  await f.db.insert(schema.member).values(
    extraActors.map((a) => ({
      id: `${a.userId}-a`,
      userId: a.userId,
      organizationId: f.orgA,
      role: "member",
    })),
  );
  await f.db
    .insert(schema.entities)
    .values(extraActors.map((a) => rootEntityValues(f.orgA, "actor", a.actorId)));
  await f.db.insert(schema.actors).values(
    extraActors.map((a) => ({
      entityId: a.actorId,
      organizationId: f.orgA,
      userId: a.userId,
      type: "human" as const,
    })),
  );

  // Create 1 DM + 15 channels (16 conversations total).
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const channels = [];
  for (let c = 0; c < 15; c++) {
    const channel = await alice.createConversation({ kind: "channel", name: `Chan ${c}` });
    await bob.joinConversation(channel.id);
    channels.push(channel);
  }
  const conversations = [dm, ...channels];

  const baseTime = new Date("2026-01-01T00:00:00Z").getTime();
  let tick = 0;
  const nextTime = () => new Date(baseTime + ++tick * 1000);

  // Seed 60 root messages per conversation (960 roots), 6 threads per conversation (96 threads),
  // and 25 historical already-read replies per thread (2,400 read replies).
  const rootRows: (typeof messagingMessages.$inferInsert)[] = [];
  const replyRows: (typeof messagingMessages.$inferInsert)[] = [];
  const timelineReadRows: (typeof messagingReadPositions.$inferInsert)[] = [];
  const threadReadRows: (typeof messagingThreadReadPositions.$inferInsert)[] = [];

  const dmThreads: string[] = [];
  const channel0Threads: string[] = [];
  const channel1Threads: string[] = [];

  for (let cIdx = 0; cIdx < conversations.length; cIdx++) {
    const conv = conversations[cIdx]!;
    let lastRootId = "";
    let lastRootAt = new Date(baseTime);
    const convThreads: string[] = [];

    for (let r = 0; r < 60; r++) {
      const id = crypto.randomUUID();
      const createdAt = nextTime();
      rootRows.push({
        id,
        conversationId: conv.id,
        authorOrganizationId: f.orgA,
        authorActorEntityId: f.alice,
        body: `Root ${cIdx}-${r}`,
        createdAt,
      });
      if (r < 6) convThreads.push(id);
      lastRootId = id;
      lastRootAt = createdAt;
    }

    if (cIdx === 0) dmThreads.push(...convThreads);
    if (cIdx === 1) channel0Threads.push(...convThreads);
    if (cIdx === 2) channel1Threads.push(...convThreads);

    timelineReadRows.push({
      conversationId: conv.id,
      organizationId: f.orgA,
      actorEntityId: f.bob,
      messageId: lastRootId,
      messageCreatedAt: lastRootAt,
    });

    for (const threadId of convThreads) {
      let lastReplyId = "";
      let lastReplyAt = new Date(baseTime);
      for (let i = 0; i < 25; i++) {
        const id = crypto.randomUUID();
        const createdAt = nextTime();
        replyRows.push({
          id,
          conversationId: conv.id,
          threadId,
          authorOrganizationId: f.orgA,
          authorActorEntityId: f.alice,
          body: `Read reply ${i}`,
          createdAt,
        });
        lastReplyId = id;
        lastReplyAt = createdAt;
      }
      threadReadRows.push({
        conversationId: conv.id,
        threadId,
        organizationId: f.orgA,
        actorEntityId: f.bob,
        messageId: lastReplyId,
        messageCreatedAt: lastReplyAt,
      });
      for (const extra of extraActors) {
        threadReadRows.push({
          conversationId: conv.id,
          threadId,
          organizationId: f.orgA,
          actorEntityId: extra.actorId,
          messageId: lastReplyId,
          messageCreatedAt: lastReplyAt,
        });
      }
    }
  }

  // Insert in batches to stay well below parameter limits.
  await f.db.insert(messagingMessages).values(rootRows);
  for (let i = 0; i < replyRows.length; i += 500) {
    await f.db.insert(messagingMessages).values(replyRows.slice(i, i + 500));
  }
  await f.db.insert(messagingReadPositions).values(timelineReadRows);
  for (let i = 0; i < threadReadRows.length; i += 500) {
    await f.db.insert(messagingThreadReadPositions).values(threadReadRows.slice(i, i + 500));
  }

  // Add a small set of real unread scenarios:
  // 1. Unread reply in DM thread 0 (implicitly followed)
  const unreadDmReply = await alice.sendMessage(dm.id, "DM unread reply", dmThreads[0]);
  // 2. Settled DM thread 1: normal reply must not count, mention reply must count
  await alice.settleMessage(dmThreads[1]!);
  await alice.sendMessage(dm.id, "Settled routine reply", dmThreads[1]);
  const unreadSettledMention = await alice.sendMessage(
    dm.id,
    `@[person:${f.bob}] settled ping`,
    dmThreads[1],
  );
  // 3. Channel 0 thread 0: Bob participates, then Alice replies (implicitly followed)
  await bob.sendMessage(channels[0]!.id, "Bob joining thread", channel0Threads[0]);
  const unreadFollowedChannelReply = await alice.sendMessage(
    channels[0]!.id,
    "Reply in followed channel thread",
    channel0Threads[0],
  );
  // 4. Channel 0 thread 1: deleted reply (must not count)
  const deletedReply = await alice.sendMessage(
    channels[0]!.id,
    "Will be deleted",
    channel0Threads[0],
  );
  await alice.deleteMessage(deletedReply.id);
  // 5. Channel 1 thread 0: unfollowed thread with normal reply (must not count)
  await alice.sendMessage(channels[1]!.id, "Unfollowed chatter", channel1Threads[0]);
  // 6. Channel 1 thread 1: unfollowed thread with mention (must count!)
  const unreadUnfollowedMention = await alice.sendMessage(
    channels[1]!.id,
    `@[person:${f.bob}] unfollowed ping`,
    channel1Threads[1],
  );

  await f.db.execute(
    sql`ANALYZE messaging_conversations, messaging_participants, messaging_messages, messaging_read_positions, messaging_thread_read_positions, messaging_thread_followers`,
  );

  const scope = { userId: "bob", organizationId: f.orgA };
  const resolved = await workspaceContext(f.db, scope);
  const recorded = recordQueries();
  const reader = createMessagingRepository(recorded.db, scope, resolved);

  const counts = await reader.unreadCounts();
  const ids = await reader.unreadMessageIds();

  // Assert exact correctness first.
  const byConv = new Map(counts.map((c) => [c.conversationId, c]));
  expect(byConv.get(dm.id)).toEqual({
    conversationId: dm.id,
    unreadCount: 2,
    mentionCount: 1,
    badgeCount: 2,
    firstUnreadMessageId: null,
    unreadReplyThreadIds: [dmThreads[0]!, dmThreads[1]!],
  });
  expect(byConv.get(channels[0]!.id)).toEqual({
    conversationId: channels[0]!.id,
    unreadCount: 1,
    mentionCount: 0,
    badgeCount: 1,
    firstUnreadMessageId: null,
    unreadReplyThreadIds: [channel0Threads[0]!],
  });
  expect(byConv.get(channels[1]!.id)).toEqual({
    conversationId: channels[1]!.id,
    unreadCount: 1,
    mentionCount: 1,
    badgeCount: 1,
    firstUnreadMessageId: null,
    unreadReplyThreadIds: [channel1Threads[1]!],
  });
  expect(counts).toHaveLength(3);
  expect(new Set(ids)).toEqual(
    new Set([
      unreadDmReply.id,
      unreadSettledMention.id,
      unreadFollowedChannelReply.id,
      unreadUnfollowedMention.id,
    ]),
  );

  // Inspect EXPLAIN (ANALYZE, BUFFERS) on the replies query (query index 1 from unreadCounts())
  // and on unreadMessageIds() (query index 2).
  expect(recorded.queries).toHaveLength(3); // timeline, replies, unreadMessageIds
  const repliesPlan = await explainAnalyze(recorded.queries[1]!, recorded.parameters[1]!);
  const allNodes = planNodes(repliesPlan);

  const mtrpScans = allNodes.filter(
    (n) => n["Relation Name"] === "messaging_thread_read_positions",
  );
  const mtrpIndexNodes = allNodes.filter(
    (n) => n["Index Name"] === "messaging_thread_read_positions_actor_idx",
  );
  const mtrpTotalLoops = mtrpScans.reduce((sum, n) => sum + n["Actual Loops"], 0);
  const replyMessageScans = allNodes.filter(
    (n) =>
      n["Relation Name"] === "messaging_messages" &&
      n.Alias !== "root" &&
      n.Alias !== "followed_in_thread",
  );
  const repliesBuffers = totalSharedBuffers(repliesPlan);

  const idsPlan = await explainAnalyze(recorded.queries[2]!, recorded.parameters[2]!);
  const idsNodes = planNodes(idsPlan);
  const idsMtrpScans = idsNodes.filter(
    (n) => n["Relation Name"] === "messaging_thread_read_positions",
  );
  const idsMtrpIndexNodes = idsNodes.filter(
    (n) => n["Index Name"] === "messaging_thread_read_positions_actor_idx",
  );
  const idsMtrpTotalLoops = idsMtrpScans.reduce((sum, n) => sum + n["Actual Loops"], 0);

  // Also verify single-conversation unreadCounts(dm.id) scopes actor_thread_reads to that conversation.
  const singleRecorded = recordQueries();
  const singleCounts = await createMessagingRepository(
    singleRecorded.db,
    scope,
    resolved,
  ).unreadCounts(dm.id);
  expect(singleCounts).toEqual([byConv.get(dm.id)!]);
  const singleRepliesPlan = await explainAnalyze(
    singleRecorded.queries[1]!,
    singleRecorded.parameters[1]!,
  );
  const singleNodes = planNodes(singleRepliesPlan);
  const singleMtrpIndexNodes = singleNodes.filter(
    (n) => n["Index Name"] === "messaging_thread_read_positions_actor_idx",
  );

  // Work budgets:
  // 1. messaging_messages reply scan happens ONCE (single CTE), not twice (outer + candidate subquery).
  expect(replyMessageScans).toHaveLength(1);
  // 2. messaging_thread_read_positions uses the actor-leading index with <= 2 scan loops (no O(N_replies) nested loop!).
  expect(mtrpIndexNodes.length).toBeGreaterThanOrEqual(1);
  expect(mtrpTotalLoops).toBeLessThanOrEqual(2);
  expect(idsMtrpIndexNodes.length).toBeGreaterThanOrEqual(1);
  expect(idsMtrpTotalLoops).toBeLessThanOrEqual(2);
  expect(singleMtrpIndexNodes.length).toBeGreaterThanOrEqual(1);
  // 3. Total shared buffers stay bounded (old unoptimized code hits >7,500 shared buffers here).
  expect(repliesBuffers).toBeLessThan(600);
  expect(totalSharedBuffers(idsPlan)).toBeLessThan(800);
});
