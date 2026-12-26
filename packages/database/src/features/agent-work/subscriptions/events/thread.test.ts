import { AccessDeniedError, ValidationError } from "../../../../errors";
import { agentSubscriptions, agentWorkItems, messagingMessages } from "../../../../schema";
import { conversationSubscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { rejection } from "../../../../testing/rejection";
import { claimThreadReply } from "../../admission/messages/decision";
import { routeMessage } from "../../admission/messages/router";
import { updateSubscription } from "../subscriptions";
import { conversationCandidates } from "./match";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("routing loads only the channel watch and the addressed thread", async () => {
  const x = await conversationSubscriptionFixture(f);
  const first = await x.post({ userId: "bob" }, "First");
  const second = await x.post({ userId: "bob" }, "Second");
  const channel = await x.subscribeTo();
  const thread = await x.subscribeTo(x.channel.id, { threadId: first.id });
  await x.subscribeTo(x.channel.id, { threadId: second.id });
  const { db, queries } = recordQueries();
  const rows = await conversationCandidates(db, x.channel.id, first.id);
  expect(rows.map((row) => row.id).sort()).toEqual([channel.id, thread.id].sort());
  expect(queries.filter((query) => query.includes("agent_object_bindings"))).toHaveLength(0);
});

test("a standing channel instruction handles a reply once despite an automatic follow", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] check tasks`);
  const channel = await x.subscribeTo(x.channel.id, {
    standing: true,
    instructions: "Report task counts.",
  });
  const reply = await x.post({ userId: "bob" }, "How many are ready?", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: channel.id, messageIds: [reply.id] }),
  ]);
});

test("an automatic thread follow handles a teammate reply once despite a separate channel watch", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] check tasks`);
  const channel = await x.subscribeTo();
  const reply = await x.post({ userId: "bob" }, "How many are ready to close?", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  const [follow] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.scopeThreadId, root.id));
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: follow!.id, messageIds: [reply.id] }),
  ]);

  await x.run((db) => updateSubscription(db, follow!, { paused: true }, "owner"));
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, reply.id));
  await x.run((db) =>
    routeMessage(db, { userId: "bob", organizationId: f.orgA }, stored!, "channel", true),
  );
  await (await claimThreadReply(f.db))!.complete(0);
  expect((await x.reload(channel)).eventsMatched).toBe(0);
  await x.post({ userId: "bob" }, "New update", root.id);
  await (await claimThreadReply(f.db))!.complete("none");
  expect((await x.reload(channel)).eventsMatched).toBe(1);
});

test("replaying a reply after pausing its thread watch cannot wake the overlapping channel watch", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Report");
  const channel = await x.subscribeTo();
  const thread = await x.subscribeTo(x.channel.id, { threadId: root.id });
  const reply = await x.post({ userId: "bob" }, "Ready", root.id);
  expect((await x.reload(thread)).eventsMatched).toBe(1);
  await x.run((db) => updateSubscription(db, thread, { paused: true }, "owner"));
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, reply.id));
  await x.run((db) =>
    routeMessage(db, { userId: "bob", organizationId: f.orgA }, stored!, "channel", true),
  );
  expect((await x.reload(channel)).eventsMatched).toBe(0);
  expect(await x.claim({}, new Date(Date.now() + 600_000))).toEqual([]);
});

test("reactions stay quiet while a short reply reaches a watched thread", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Ready?");
  const thread = await x.subscribeTo(x.channel.id, { threadId: root.id });
  await f.messaging("alice").toggleReaction(root.id, "👍");
  expect(await x.items()).toEqual([]);
  expect(await x.reload(thread)).toMatchObject({ eventsMatched: 0, eventsSkipped: 0 });
  const reply = await x.post({ userId: "bob" }, "Yes", root.id);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: thread.id, messageIds: [reply.id] }),
  ]);
});

test("a thread filter admits its root and replies, with zero queued work for unrelated messages", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Report");
  const subscription = await x.subscribeTo(x.channel.id, { threadId: root.id });

  const other = await x.post({ userId: "bob" }, "Other report");
  await x.post({ userId: "bob" }, "Other details", other.id);
  expect(await x.items()).toEqual([]);
  expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 0, eventsSkipped: 0 });

  const [storedRoot] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, root.id));
  await x.run((db) =>
    routeMessage(db, { userId: "bob", organizationId: f.orgA }, storedRoot!, "channel", true),
  );
  const reply = await x.post({ userId: "bob" }, "More evidence", root.id);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id, messageIds: [root.id, reply.id] }),
  ]);
  expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 2 });
});

test("thread subscriptions have distinct targets and repeating the same target keeps its instructions", async () => {
  const x = await conversationSubscriptionFixture(f);
  const first = await x.post({ userId: "bob" }, "First");
  const second = await x.post({ userId: "bob" }, "Second");
  const one = await x.subscribeTo(x.channel.id, { threadId: first.id });
  const two = await x.subscribeTo(x.channel.id, { threadId: second.id });
  const whole = await x.subscribeTo();
  const again = await x.subscribeTo(x.channel.id, { threadId: first.id, instructions: "Changed" });
  expect(new Set([one.id, two.id, whole.id]).size).toBe(3);
  expect(again).toMatchObject({ id: one.id, instructions: one.instructions });
});

test("a watched thread must be an accessible root in the selected conversation", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Root");
  const reply = await x.post({ userId: "bob" }, "Reply", root.id);
  const other = await f.messaging("alice").createConversation({ kind: "channel", name: "other" });
  for (const [conversationId, threadId] of [
    [x.channel.id, reply.id],
    [other.id, root.id],
    [x.channel.id, crypto.randomUUID()],
  ])
    expect(await rejection(x.subscribeTo(conversationId, { threadId }))).toBeInstanceOf(
      ValidationError,
    );
  const hidden = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "hidden",
    private: true,
  });
  const hiddenRoot = await x.post({ userId: "bob" }, "Private", undefined, hidden.id);
  expect(await rejection(x.subscribeTo(hidden.id, { threadId: hiddenRoot.id }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      x.subscribe({
        scope: "record",
        recordId: x.task.entityId,
        threadId: root.id,
        instructions: "Watch",
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("updating a thread filter changes only that filter and null restores whole-conversation matching", async () => {
  const x = await conversationSubscriptionFixture(f);
  const first = await x.post({ userId: "bob" }, "First");
  const second = await x.post({ userId: "bob" }, "Second");
  const subscription = await x.subscribeTo(x.channel.id, { threadId: first.id });
  const updated = await x.run((db) =>
    updateSubscription(db, subscription, { threadId: second.id }, "owner"),
  );
  expect(updated).toMatchObject({
    scopeThreadId: second.id,
    instructions: subscription.instructions,
  });
  await x.post({ userId: "bob" }, "Not watched", first.id);
  expect(await x.items()).toEqual([]);
  const reply = await x.post({ userId: "bob" }, "Watched", second.id);
  expect((await x.items())[0]!.sourceRef).toMatchObject({ messageIds: [reply.id] });
  await x.run((db) => updateSubscription(db, updated, { threadId: null }, "owner"));
  const top = await x.post({ userId: "bob" }, "Now watched too");
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [reply.id], thread: { id: second.id, root: false } }),
    expect.objectContaining({ messageIds: [top.id], thread: { id: top.id, root: true } }),
  ]);
});

test("changing a thread filter validates the new root and refuses a target already watched", async () => {
  const x = await conversationSubscriptionFixture(f);
  const first = await x.post({ userId: "bob" }, "First");
  const second = await x.post({ userId: "bob" }, "Second");
  const reply = await x.post({ userId: "bob" }, "Details", second.id);
  const subscription = await x.subscribeTo(x.channel.id, { threadId: first.id });
  await x.subscribeTo(x.channel.id, { threadId: second.id });
  for (const threadId of [reply.id, second.id, crypto.randomUUID()])
    expect(
      await rejection(x.run((db) => updateSubscription(db, subscription, { threadId }, "owner"))),
    ).toBeInstanceOf(ValidationError);
  expect(await x.reload(subscription)).toMatchObject({ scopeThreadId: first.id });
});

test("a thread filter still checks access when matching and delivering replies", async () => {
  const x = await conversationSubscriptionFixture(f);
  const channel = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "private",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await x.post({ userId: "bob" }, "Private report", undefined, channel.id);
  await x.subscribeTo(channel.id, { threadId: root.id });
  const reply = await x.post({ userId: "bob" }, "Evidence", root.id, channel.id);
  await f.messaging("alice").leaveConversation(channel.id);
  await x.post({ userId: "bob" }, "Not visible", root.id, channel.id);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [reply.id] }),
  ]);
  const [turn] = await x.claim({}, new Date(Date.now() + 10 * 60_000));
  expect(turn!.items[0]!.body).not.toContain(reply.id);
  expect(turn!.items[0]!.body).toContain("None of these events is visible");
});

test("a matching owner mention reaches the agent once, not again through its thread subscription", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const root = await x.post({ userId: "bob" }, "Report");
  await x.subscribeTo(x.channel.id, { threadId: root.id });
  const message = await x.post(
    { userId: "alice" },
    `@[agent:${x.agent.actorId}] investigate`,
    root.id,
  );
  const items = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.userAgentId, x.agent.agentId));
  expect(
    items.filter((item) => item.source === "owner_message").map((item) => item.sourceRef),
  ).toEqual([expect.objectContaining({ messageId: message.id })]);
  expect(await x.items()).toEqual([]);
});

test("deleting a watched root removes its subscription rather than widening it to the channel", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Report");
  const subscription = await x.subscribeTo(x.channel.id, { threadId: root.id });
  await f.db.delete(messagingMessages).where(eq(messagingMessages.id, root.id));
  expect(
    await f.db.select().from(agentSubscriptions).where(eq(agentSubscriptions.id, subscription.id)),
  ).toEqual([]);
  await x.post({ userId: "bob" }, "Unrelated");
  expect(await x.items()).toEqual([]);
});
