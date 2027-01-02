import { agentWorkFixture } from "../../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../../testing/plans";
import { recordQueries } from "../../../../testing/queries";
import { endHeldViews, extendHeldViews } from "../../read-state/held-views";
import {
  messagingReadExceptions,
  messagingThreadReadPositions,
} from "../../read-state/read-state.schema";
import { createMessagingService } from "../../service";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

async function conversations() {
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const channel = await alice.createConversation({ kind: "channel", name: "Launch" });
  await bob.joinConversation(channel.id);
  const root = await alice.sendMessage(channel.id, "Plan");
  await bob.markRead(channel.id, root.id);
  return { alice, bob, dm, channel, root };
}

test("a transferred thread keeps its cursor but stops reading arrivals for the old pane", async () => {
  const { alice, bob, dm, channel, root } = await conversations();
  const seen = await alice.sendMessage(channel.id, "Seen", root.id);
  await bob.markRead(channel.id, seen.id, { viewing: true, threadId: root.id });
  await alice.moveThread(root.id, dm.id);
  const next = await alice.sendMessage(dm.id, "New", root.id);
  expect(await bob.unreadMessageIds()).toEqual([next.id]);
});

test("an old pane cannot renew or release a reopened thread in its new conversation", async () => {
  const { alice, bob, dm, channel, root } = await conversations();
  await alice.moveThread(root.id, dm.id);
  await bob.markRead(dm.id, root.id, { viewing: true, threadId: root.id });
  await f.db
    .update(messagingThreadReadPositions)
    .set({ viewingUntil: sql`now() + interval '10 seconds'` })
    .where(eq(messagingThreadReadPositions.actorEntityId, f.bob));
  const old = { actorEntityId: f.bob, conversationId: channel.id, threadId: root.id };
  const current = { ...old, conversationId: dm.id };
  expect(await extendHeldViews(f.db, [old])).toBe(0);
  expect(await endHeldViews(f.db, [old])).toBe(0);
  expect(await extendHeldViews(f.db, [current])).toBe(1);
  expect(await endHeldViews(f.db, [current])).toBe(1);
});

test("a reply exception follows a thread only while the reader retains access", async () => {
  const { alice, bob, dm, channel, root } = await conversations();
  const pending = await alice.sendMessage(channel.id, "Unread", root.id);
  const latest = await alice.sendMessage(channel.id, "Read", root.id);
  await bob.markRead(channel.id, latest.id);
  await f.db.insert(messagingReadExceptions).values({
    organizationId: f.orgA,
    actorEntityId: f.bob,
    messageId: pending.id,
    unread: true,
  });
  await alice.moveThread(root.id, dm.id);
  expect(await bob.unreadMessageIds()).toEqual([pending.id]);
  const privateChat = await agentWorkFixture(f);
  await alice.moveThread(root.id, privateChat.dm.id);
  expect(
    await f.db
      .select()
      .from(messagingReadExceptions)
      .where(eq(messagingReadExceptions.actorEntityId, f.bob)),
  ).toEqual([]);
});

for (const replies of [8, 256]) {
  test(`preserving reads on transfer skips ${replies} replies with unchanged roots`, async () => {
    const { bob, dm, channel, root } = await conversations();
    const marker = await bob.sendMessage(dm.id, "Marker");
    await bob.markRead(dm.id, marker.id);
    await f.db.execute(sql`
      INSERT INTO messaging_messages (conversation_id, thread_id, author_organization_id, author_actor_entity_id, body)
      SELECT ${channel.id}, ${root.id}, ${f.orgA}, ${f.alice}, 'Reply ' || i FROM generate_series(1, ${replies}) i
    `);
    const recorded = recordQueries();
    const mover = createMessagingService(recorded.db, { userId: "alice", organizationId: f.orgA });
    await mover.moveThread(root.id, dm.id);
    expect(await bob.unreadCounts()).toMatchObject([
      { conversationId: dm.id, unreadCount: replies, firstUnreadMessageId: null },
    ]);
    // Both timelines cover the root and there are no exceptions, so replay is a no-op.
    let visited = 0;
    for (const [index, query] of recorded.queries.entries()) {
      if (
        !/insert into "messaging_read_exceptions"|update "messaging_thread_read_positions"/i.test(
          query,
        )
      )
        continue;
      visited += rowsVisited(await explainAnalyze(query, recorded.parameters[index]!));
    }
    console.log({ replies, visited });
    expect(visited).toBeGreaterThan(0);
    expect(visited).toBeLessThan(250);
  });
}
