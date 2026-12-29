import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { measureDatabaseWork } from "../../../measurement";
import { agentWorkFixture } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { createFeedService } from "../../notifications/service";
import { createMessagingService } from "../service";
import { endHeldViews, extendHeldViews, heldViewingSeconds } from "./held-views";
import { messagingReadPositions, messagingThreadReadPositions } from "./read-state.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const send = (conversationId: string, body: string, threadId?: string) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).sendMessage(
      conversationId,
      body,
      threadId,
    ),
  );
const mark = (
  conversationId: string,
  messageId: string,
  options: { threadId?: string; viewing?: boolean },
) => f.messaging("bob").markRead(conversationId, messageId, options);
const bobAlert = () => ({
  audience: realtimeKeys.actor(f.orgA, f.bob),
  domain: "notifications" as const,
});
const leases = async () => ({
  timeline: (
    await f.db
      .select({ until: messagingReadPositions.viewingUntil })
      .from(messagingReadPositions)
      .where(eq(messagingReadPositions.actorEntityId, f.bob))
  )[0]?.until,
  thread: (
    await f.db
      .select({ until: messagingThreadReadPositions.viewingUntil })
      .from(messagingThreadReadPositions)
      .where(eq(messagingThreadReadPositions.actorEntityId, f.bob))
  )[0]?.until,
});
const age = (seconds: number) =>
  f.db
    .update(messagingReadPositions)
    .set({ viewingUntil: new Date(Date.now() + seconds * 1000) })
    .where(eq(messagingReadPositions.actorEntityId, f.bob));

async function viewedDm() {
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = (await send(dm.id, "root")).result;
  await mark(dm.id, root.id, { viewing: true });
  await mark(dm.id, root.id, { threadId: root.id, viewing: true });
  const views = [
    { actorEntityId: f.bob, conversationId: dm.id },
    { actorEntityId: f.bob, conversationId: dm.id, threadId: root.id },
  ];
  return { dm, root, views };
}

test("a held view keeps the lease alive in one statement for the timeline and the thread", async () => {
  const { dm, root, views } = await viewedDm();
  await age(1);
  const measured = await measureDatabaseWork(() => extendHeldViews(f.db, views));
  // Before: each pane renewed over HTTP every 30 s (BEGIN, read, COMMIT and the request).
  expect(measured.statements).toBe(1);
  // Only the timeline is near expiry. The thread still has the longer initial lease.
  expect(measured.result).toBe(1);
  const { timeline, thread } = await leases();
  expect(timeline!.getTime()).toBeGreaterThan(Date.now() + (heldViewingSeconds - 5) * 1000);
  expect(thread!.getTime()).toBeGreaterThan(Date.now() + 40_000);
  const reply = await send(dm.id, "reply", root.id);
  const message = await send(dm.id, "in the timeline");
  expect(reply.hints).not.toContainEqual(bobAlert());
  expect(message.hints).not.toContainEqual(bobAlert());
  expect(await f.messaging("bob").unreadCounts()).toEqual([]);
});

test("an ended or expired lease stays ended: later messages are unread and alert", async () => {
  const { dm, views } = await viewedDm();
  expect(await endHeldViews(f.db, views)).toBe(2);
  expect(await leases()).toEqual({ timeline: null, thread: null });
  expect(await extendHeldViews(f.db, views)).toBe(0);
  const ended = await send(dm.id, "after the pane closed");
  expect(ended.hints).toContainEqual(bobAlert());
  await mark(dm.id, ended.result.id, { viewing: true });
  await age(-1);
  expect(await extendHeldViews(f.db, views.slice(0, 1))).toBe(0);
  const lapsed = await send(dm.id, "after the connection went silent");
  expect(lapsed.hints).toContainEqual(bobAlert());
  expect(await f.messaging("bob").unreadCounts()).toMatchObject([
    { firstUnreadMessageId: lapsed.result.id },
  ]);
});

test("after the workspace releases its view, an agent DM alerts its owner and stays unread", async () => {
  const { alice, agentIdentity, dm, owner } = await agentWorkFixture(f);
  const prompt = await alice.sendMessage(dm.id, "Check the report");
  await alice.markRead(dm.id, prompt.id, { viewing: true });
  expect(await endHeldViews(f.db, [{ actorEntityId: f.alice, conversationId: dm.id }])).toBe(1);
  const reply = await commit(f.db, (tx) =>
    createMessagingService(tx, agentIdentity).sendMessage(dm.id, "Report ready"),
  );
  expect(reply.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.alice),
    domain: "notifications",
  });
  expect(await alice.unreadCounts()).toMatchObject([{ firstUnreadMessageId: reply.result.id }]);
  expect(await createFeedService(f.db, owner).list()).toMatchObject([
    {
      conversationId: dm.id,
      messageId: reply.result.id,
      readAt: null,
      alert: true,
    },
  ]);
});

test("a held view reaches only its own person's lease", async () => {
  const { dm, views } = await viewedDm();
  await age(1);
  expect(await extendHeldViews(f.db, [{ actorEntityId: f.alice, conversationId: dm.id }])).toBe(0);
  expect(await endHeldViews(f.db, [{ actorEntityId: f.alice, conversationId: dm.id }])).toBe(0);
  expect((await leases()).timeline!.getTime()).toBeLessThan(Date.now() + 2000);
  expect(await extendHeldViews(f.db, views.slice(0, 1))).toBe(1);
});
