import { automaticThreadFollow } from "@substrate/contracts/agent-work";

import { ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { agentSubscriptions, agentWorkItems } from "../../../schema";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { raceCommit } from "../../../testing/locks";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { claimThreadReply } from "../admission/messages/decision";
import { finishTurn } from "../host/lifecycle/finish";
import { ensureThreadFollow, deleteExpiredThreadFollows } from "./automatic";
import { fireDueReviews } from "./review/review";
import { createSubscription, updateSubscription } from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const follows = () =>
    f.db
      .select()
      .from(agentSubscriptions)
      .where(eq(agentSubscriptions.userAgentId, x.agent.agentId));
  return { ...x, follows };
}

test("same-org owner mentions do not create an automatic thread follow, and teammate replies route through the decision model", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  // Work budget: same-org owner mentions no longer create persistent 14-day thread follows.
  expect(await x.follows()).toEqual([]);
  expect(await x.items()).toEqual([]);
  const reply = await x.post({ userId: "bob" }, "Can you explain the result?", root.id);
  expect(await x.items()).toEqual([]);
  await (await claimThreadReply(f.db))!.complete(0);
  const [follow] = await x.follows();
  expect(follow).toMatchObject({
    scope: "conversation",
    scopeConversationId: x.channel.id,
    scopeThreadId: root.id,
    destinationConversationId: x.channel.id,
    destinationThreadId: root.id,
  });
  expect(follow!.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: follow!.id, messageIds: [reply.id] }),
  ]);
  await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] also check this`, root.id);
  expect((await x.follows()).map((row) => row.id)).toEqual([follow!.id]);
});

test("deleting an automatically followed thread drops its queued work even when the channel is archived", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  await x.post({ userId: "bob" }, "Please check", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  const [follow] = await x.follows();
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);

  await f.messaging("alice").deleteMessage(root.id);
  await f.messaging("alice").setChannelArchived(x.channel.id, true);

  expect((await x.follows()).map((row) => row.id)).not.toContain(follow!.id);
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
});

test("a named teammate reply expedites only an active follow, never an owner request", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  await x.post({ userId: "alice", actorEntityId: x.agent.actorId }, "Ready", root.id);
  const send = () => x.post({ userId: "bob" }, "Hey Research, find W27 companies", root.id);
  const reply = await send();
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.agents).toHaveLength(1);
  expect(claim?.packet?.context.map((entry) => entry.speaker)).toEqual(["other", 0]);
  expect(await x.items()).toEqual([]);
  await claim!.complete(0);
  const [item] = await x.items();
  expect(item?.sourceRef).toMatchObject({ source: "subscription_event", messageIds: [reply.id] });
  expect(item!.availableAt.getTime()).toBeLessThanOrEqual(Date.now());

  const next = await send();
  const pending = await claimThreadReply(f.db);
  const [follow] = await x.follows();
  await x.run((db) => updateSubscription(db, follow!, { paused: true }, "owner"));
  await pending!.complete(0);
  const rows = await f.db.select().from(agentWorkItems);
  for (const { sourceRef } of rows) {
    if ("messageId" in sourceRef) expect(sourceRef.messageId).not.toBe(next.id);
    if ("messageIds" in sourceRef) expect(sourceRef.messageIds).not.toContain(next.id);
  }
});

test("membership and other people's mentions do not start following, and unrelated threads do not wake it", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "bob" }, `@[agent:${x.agent.actorId}] investigate`);
  expect(await x.follows()).toEqual([]);
  await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`, root.id);
  await x.post({ userId: "bob" }, "Unrelated");
  expect(await x.items()).toEqual([]);
});

test("human thread replies renew an active follow, but pauses and expired follows are not revived", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  const follow = await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  const soon = new Date(Date.now() + 60_000);
  await f.db
    .update(agentSubscriptions)
    .set({ expiresAt: soon })
    .where(eq(agentSubscriptions.id, follow.id));
  await x.post({ userId: "bob" }, "More evidence", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  expect((await x.reload(follow)).expiresAt!.getTime()).toBeGreaterThan(soon.getTime());
  await x.run((db) => updateSubscription(db, follow, { paused: true }, "owner"));
  const paused = await x.reload(follow);
  await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  expect(await x.reload(follow)).toMatchObject({ status: "paused", expiresAt: paused.expiresAt });
  await f.db
    .update(agentSubscriptions)
    .set({ expiresAt: new Date(0) })
    .where(eq(agentSubscriptions.id, follow.id));
  const before = (await x.items()).length;
  await x.post({ userId: "bob" }, "Late evidence", root.id);
  expect(await x.items()).toHaveLength(before);
  const renewed = await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  expect(renewed.id).not.toBe(follow.id);
  expect(renewed.status).toBe("active");
});

test("automatic follows have a bounded budget independent of manual subscriptions", async () => {
  const x = await fixture();
  const manual = await x.subscribe({
    scope: "record",
    recordId: x.project.entityId,
    instructions: "Watch the project.",
  });
  const roots: Awaited<ReturnType<typeof x.post>>[] = [];
  for (let i = 0; i <= automaticThreadFollow.perAgent; i++)
    roots.push(await x.post({ userId: "bob" }, `Topic ${i}`));
  for (const [index, root] of roots.entries()) {
    await x.run((db) =>
      ensureThreadFollow(
        db,
        x.agentRef,
        x.channel.id,
        root.id,
        new Date(Date.now() + index * 1000),
      ),
    );
    if (index === 0) await x.post({ userId: "alice" }, "Evidence in the oldest thread", root.id);
  }
  const anotherManual = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the task.",
  });
  const rows = await x.follows();
  expect(rows.filter((row) => row.automaticSlot !== null)).toHaveLength(
    automaticThreadFollow.perAgent,
  );
  expect(rows.some((row) => row.id === manual.id)).toBe(true);
  expect(rows.some((row) => row.id === anotherManual.id)).toBe(true);
  expect(rows.some((row) => row.scopeThreadId === roots[0]!.id)).toBe(false);
  expect(rows.some((row) => row.scopeThreadId === roots.at(-1)!.id)).toBe(true);
  expect(await x.claim({}, new Date(Date.now() + 70_000))).toEqual([]);
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
});

test("expiry cleanup is batched and drops pending events without deleting manual subscriptions", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  const reply = await x.post({ userId: "bob" }, "Evidence", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  const [follow] = await x.follows();
  const manual = await x.subscribeTo();
  await f.db
    .update(agentSubscriptions)
    .set({ expiresAt: new Date(0) })
    .where(eq(agentSubscriptions.id, follow!.id));
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);
  const recorded = recordQueries();
  expect(await deleteExpiredThreadFollows(recorded.db, new Date(), 1)).toBe(1);
  expect(recorded.queries.some((query) => selectsFrom(query, "agent_work_items"))).toBe(false);
  expect((await x.follows()).map((row) => row.id)).toEqual([manual.id]);
  const [item] = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.source, "subscription_event"));
  expect(item).toMatchObject({
    status: "dropped",
    sourceRef: expect.objectContaining({ messageIds: [reply.id] }),
  });
});

test("an expired active follow hears no new replies and queued events cannot start a turn before cleanup", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  const [ownerTurn] = await x.claim();
  await x.run(async (db) =>
    finishTurn(
      db,
      await x.turnRow(ownerTurn!.turn.id),
      { status: "completed", outcome: "silent" },
      null,
      new Date(),
    ),
  );
  await x.post({ userId: "bob" }, "Early evidence", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  const [follow] = await x.follows();
  await f.db
    .update(agentSubscriptions)
    .set({ expiresAt: new Date(0) })
    .where(eq(agentSubscriptions.id, follow!.id));
  const late = await x.post({ userId: "bob" }, "Late evidence", root.id);
  expect(JSON.stringify(await x.items())).not.toContain(late.id);
  expect(await x.claim({}, new Date(Date.now() + 70_000))).toEqual([]);
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
});

test("cleanup leaves a live subscription turn alone until it ends", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "bob" }, "Investigation");
  const follow = await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  await x.post({ userId: "alice" }, "Evidence", root.id);
  const [turn] = await x.claim({}, new Date(Date.now() + 70_000));
  await f.db
    .update(agentSubscriptions)
    .set({ expiresAt: new Date(0) })
    .where(eq(agentSubscriptions.id, follow.id));
  expect(await deleteExpiredThreadFollows(f.db, new Date(), 10)).toBe(0);
  expect((await x.follows()).map((row) => row.id)).toEqual([follow.id]);
  expect((await x.turnRow(turn!.turn.id)).status).toBe("assigned");
  await x.run(async (db) =>
    finishTurn(
      db,
      await x.turnRow(turn!.turn.id),
      { status: "completed", outcome: "silent" },
      null,
      new Date(),
    ),
  );
  expect(await deleteExpiredThreadFollows(f.db, new Date(), 10)).toBe(1);
});

test("simultaneous mentions share one target and automatic slots cannot exceed the cap", async () => {
  const x = await fixture();
  const roots: Awaited<ReturnType<typeof x.post>>[] = [];
  for (let index = 0; index < automaticThreadFollow.perAgent + 2; index++)
    roots.push(await x.post({ userId: "bob" }, `Topic ${index}`));
  for (const root of roots.slice(0, -2))
    await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  const last = roots.at(-1)!;
  await Promise.all(
    [roots.at(-2)!, last, last].map((root) =>
      x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id)),
    ),
  );
  const rows = await x.follows();
  expect(rows).toHaveLength(automaticThreadFollow.perAgent);
  expect(rows.filter((row) => row.scopeThreadId === last.id)).toHaveLength(1);
  expect(new Set(rows.map((row) => row.automaticSlot)).size).toBe(automaticThreadFollow.perAgent);
});

test("an idle expiry cleanup costs one read and creates no work", async () => {
  const x = await fixture();
  const measured = await measureDatabaseWork(() =>
    deleteExpiredThreadFollows(f.db, new Date(), 10),
  );
  expect(measured.result).toBe(0);
  expect(measured.statements).toBe(1);
  expect(await x.items()).toEqual([]);
});

test("agent replies and messages after access loss do not renew automatic following", async () => {
  const x = await fixture();
  const channel = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "Private investigation",
    private: true,
    emails: ["alice@example.com"],
  });
  await f.messaging("alice").addAgent(channel.id, x.agent.agentId);
  const root = await x.post(
    { userId: "alice" },
    `@[agent:${x.agent.actorId}] investigate`,
    undefined,
    channel.id,
  );
  const follow = await x.run((db) => ensureThreadFollow(db, x.agentRef, channel.id, root.id));
  const soon = new Date(Date.now() + 60_000);
  await f.db
    .update(agentSubscriptions)
    .set({ expiresAt: soon })
    .where(eq(agentSubscriptions.id, follow.id));
  await x.post(
    { userId: "alice", actorEntityId: x.agent.actorId },
    "My result",
    root.id,
    channel.id,
  );
  expect((await x.reload(follow)).expiresAt).toEqual(soon);
  await f.messaging("alice").leaveConversation(channel.id);
  await x.post({ userId: "bob" }, "Private evidence", root.id, channel.id);
  expect((await x.reload(follow)).expiresAt).toEqual(soon);
  expect(await x.items()).toEqual([]);
});

test("an existing manual thread subscription keeps its instructions and persistence after a mention", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "bob" }, "Investigation");
  const manual = await x.subscribeTo(x.channel.id, {
    threadId: root.id,
    instructions: "Only report security findings.",
  });
  await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`, root.id);
  expect(await x.reload(manual)).toMatchObject({
    automaticSlot: null,
    expiresAt: null,
    instructions: manual.instructions,
  });
  expect(await x.follows()).toHaveLength(1);
});

test.each(["renewal", "creation"])(
  "explicit follow survives competing automatic %s",
  async (scenario) => {
    const x = await fixture();
    const root = await x.post({ userId: "alice" }, "Investigate");
    const input = {
      scope: "conversation" as const,
      conversationId: x.channel.id,
      threadId: root.id,
      instructions: "Watch for updates.",
    };
    const expected = { automaticSlot: null, expiresAt: null, instructions: input.instructions };
    if (scenario === "renewal") {
      await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
      const renewed = await raceCommit(
        (tx) => createSubscription(tx, { ...x.agentRef, kind: "harness" }, input, "owner"),
        () => x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id)),
      );
      expect(renewed).toMatchObject(expected);
    } else {
      const manual = await raceCommit(
        (tx) => ensureThreadFollow(tx, x.agentRef, x.channel.id, root.id),
        () => x.subscribe(input),
      );
      expect(manual).toMatchObject(expected);
    }
    expect(await x.follows()).toEqual([expect.objectContaining(expected)]);
  },
);

test("explicitly subscribing to an automatic follow makes it persistent without duplicating its target", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  const follow = await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  const manual = await x.subscribeTo(x.channel.id, {
    threadId: root.id,
    instructions: "Keep watching this thread for security findings.",
  });
  expect(manual).toMatchObject({
    id: follow.id,
    automaticSlot: null,
    expiresAt: null,
    instructions: "Keep watching this thread for security findings.",
    destinationConversationId: x.channel.id,
    destinationThreadId: root.id,
  });
  expect(await x.follows()).toHaveLength(1);
});

test("automatic follows cannot be widened or moved to another watched thread", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  const other = await x.post({ userId: "bob" }, "Another investigation");
  const follow = await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
  for (const threadId of [null, other.id]) {
    const error = await rejection(
      x.run((db) => updateSubscription(db, follow, { threadId }, "owner")),
    );
    expect(error).toBeInstanceOf(ValidationError);
  }
  expect((await x.reload(follow)).scopeThreadId).toBe(root.id);
});

test("automatic following alone does not start a model-driven weekly subscription review", async () => {
  const x = await fixture();
  const root = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] investigate`);
  await x.post({ userId: "bob" }, "Evidence", root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  expect(await x.run((db) => fireDueReviews(db))).toBe(0);
  expect(
    await f.db
      .select()
      .from(agentWorkItems)
      .where(eq(agentWorkItems.source, "subscription_review")),
  ).toEqual([]);
});

test("cleanup deletes only its batch and cancels queued events in a constant statement budget", async () => {
  const x = await fixture();
  for (let index = 0; index < 3; index++) {
    const root = await x.post({ userId: "bob" }, `Investigation ${index}`);
    await x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id));
    await x.post({ userId: "alice" }, "Evidence", root.id);
  }
  await f.db.update(agentSubscriptions).set({ expiresAt: new Date(0) });
  const measured = await measureDatabaseWork(() => deleteExpiredThreadFollows(f.db, new Date(), 2));
  expect(measured.result).toBe(2);
  expect(measured.statements).toBeLessThanOrEqual(9);
  expect(await x.follows()).toHaveLength(1);
  expect((await x.items()).filter((item) => item.status === "dropped")).toHaveLength(2);
  expect((await x.items()).filter((item) => item.status === "pending")).toHaveLength(1);
});
