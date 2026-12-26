import {
  conversationFilterRefused,
  conversationKindRefused,
  policyForSubscription,
  subscriptionLimits,
} from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentSubscriptions, messagingConversations } from "../../../schema";
import {
  conversationSubscriptionFixture,
  subscriptionFixture,
} from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { endDeletedAgentWork } from "../turns/stop";
import { ensureThreadFollow } from "./automatic";
import { subscriptionPolicySql } from "./policy-sql";
import {
  createSubscription,
  ensureResponsibleSubscription,
  updateSubscription,
  type NewSubscription,
  type SubscriptionChanges,
} from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("stored watches follow the same limit, review and pause rules as live matches", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const root = await x.post({ userId: "alice" }, "Launch");
  await x.run((tx) => ensureThreadFollow(tx, x.agentRef, x.channel.id, root.id));
  await x.run((tx) =>
    ensureResponsibleSubscription(
      tx,
      { ...x.agentRef, kind: "harness" },
      { conversationId: x.dm.id, threadId: null },
    ),
  );
  await x.subscribeTo();
  await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    standing: true,
    groups: ["progress"],
    instructions: "Report changes.",
  });
  await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    stopOnCompletion: true,
    groups: ["progress"],
    instructions: "Report completion.",
  });
  const rows = await f.db
    .select({
      scope: agentSubscriptions.scope,
      mode: agentSubscriptions.mode,
      automaticSlot: agentSubscriptions.automaticSlot,
      countsTowardManualLimit: subscriptionPolicySql("countsTowardManualLimit"),
      includedInWeeklyReview: subscriptionPolicySql("includedInWeeklyReview"),
      optionalObservation: subscriptionPolicySql("optionalObservation"),
    })
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.userAgentId, x.agent.agentId));
  expect(rows).toHaveLength(5);
  for (const row of rows) {
    const { countsTowardManualLimit, includedInWeeklyReview, optionalObservation } =
      policyForSubscription(row);
    expect(row).toMatchObject({
      countsTowardManualLimit,
      includedInWeeklyReview,
      optionalObservation,
    });
  }
});

test("an existing record watch checks access and finds the watch in two reads", async () => {
  const x = await subscriptionFixture(f);
  const input = { scope: "record", recordId: x.task.entityId, instructions: "Watch." } as const;
  const watch = await x.subscribe(input);
  const { db, queries } = recordQueries();
  expect(await createSubscription(db, { ...x.agentRef, kind: "harness" }, input, "owner")).toEqual({
    subscription: watch,
    created: false,
  });
  expect(queries).toHaveLength(2);
});

test("an agent can narrow and widen a standing watch's filters without changing its authority", async () => {
  const x = await subscriptionFixture(f);
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Report changes to launch work.",
    standing: true,
    groups: ["content", "progress"],
  });
  const narrowed = await x.run((db) =>
    updateSubscription(db, watch, { groups: ["content"], changedFields: ["title"] }, "agent"),
  );
  expect(narrowed).toMatchObject({
    filter: { groups: ["content"], changedFields: ["title"] },
    mode: "standing",
    instructions: watch.instructions,
    scopeEntityId: watch.scopeEntityId,
    destinationConversationId: watch.destinationConversationId,
    revision: watch.revision + 1,
  });
  const widened = await x.run((db) =>
    updateSubscription(
      db,
      narrowed,
      { groups: ["progress", "content"], changedFields: [] },
      "agent",
    ),
  );
  expect(widened).toMatchObject({
    filter: { groups: ["progress", "content"], changedFields: [] },
    mode: "standing",
    revision: narrowed.revision + 1,
  });
  const paused = await x.run((db) => updateSubscription(db, widened, { paused: true }, "owner"));
  const edited = await x.run((db) =>
    updateSubscription(db, paused, { groups: ["progress"] }, "agent"),
  );
  expect(edited).toMatchObject({
    filter: { groups: ["progress"] },
    status: "paused",
    pauseReason: "owner",
  });
  expect(
    await rejection(x.run((db) => updateSubscription(db, edited, { paused: false }, "agent"))),
  ).toBeInstanceOf(ValidationError);
  expect(await x.reload(watch)).toMatchObject({ status: "paused", pauseReason: "owner" });
});

test("standing instructions, destination and target identity remain owner-controlled", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Review");
  const watch = await x.subscribeTo(x.channel.id, { threadId: root.id, standing: true });
  for (const changes of [
    { instructions: "Replace the instruction." },
    { standing: false },
    { destination: null },
    { threadId: null },
  ] satisfies SubscriptionChanges[]) {
    const error = await rejection(x.run((db) => updateSubscription(db, watch, changes, "agent")));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("standing instruction");
  }
  expect(await x.reload(watch)).toMatchObject({
    mode: "standing",
    instructions: watch.instructions,
    scopeThreadId: root.id,
    destinationConversationId: watch.destinationConversationId,
    revision: watch.revision,
  });
});

test("only the owner can authorize a thread wait or extend it to every new message", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Review");
  const condition = { threadId: root.id, standing: true };
  expect(await rejection(x.subscribeTo(x.channel.id, condition, "agent"))).toBeInstanceOf(
    ValidationError,
  );
  const watch = await x.subscribeTo(x.channel.id, condition);
  expect(
    await rejection(x.run((db) => updateSubscription(db, watch, { threadId: null }, "agent"))),
  ).toBeInstanceOf(ValidationError);
  await x.post({ userId: "bob" }, "Unrelated");
  const reply = await x.post({ userId: "bob" }, "Yes", root.id);
  expect((await x.items()).map(({ sourceRef }) => sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [reply.id] }),
  ]);
  await x.run((db) => updateSubscription(db, watch, { threadId: null }, "owner"));
  const message = await x.post({ userId: "bob" }, "Another topic");
  expect(
    (await x.items()).filter((item) => item.status === "pending").map((item) => item.sourceRef),
  ).toEqual([expect.objectContaining({ messageIds: [message.id] })]);
});

test("switching to roots only revokes queued replies and keeps new roots", async () => {
  const x = await conversationSubscriptionFixture(f);
  const bob = { userId: "bob" };
  const root = await x.post(bob, "Original topic");
  const watch = await x.subscribeTo();
  await x.post(bob, "Queued reply", root.id);
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);
  const revised = await x.run((db) =>
    updateSubscription(db, watch, { rootMessagesOnly: true }, "owner"),
  );
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
  await x.post(bob, "Another reply", root.id);
  const next = await x.post(bob, "New topic");
  await x.run((db) => updateSubscription(db, revised, { rootMessagesOnly: true }, "owner"));
  expect(
    (await x.items()).filter((item) => item.status === "pending").map((item) => item.sourceRef),
  ).toEqual([expect.objectContaining({ messageIds: [next.id], revision: watch.revision + 1 })]);
});

test("a status condition matches only transitions to its target and revising it revokes queued work", async () => {
  const x = await subscriptionFixture(f);
  const condition = {
    scope: "record",
    groups: ["progress"],
    taskStatus: "completed",
    instructions: "Summarize the outcome.",
    standing: true,
  } satisfies NewSubscription;
  expect(
    await rejection(x.subscribe({ ...condition, recordId: x.project.entityId })),
  ).toBeInstanceOf(ValidationError);
  const watch = await x.subscribe({ ...condition, recordId: x.task.entityId });
  await x.alice.tasks.update(x.task.entityId, { status: "in_progress" });
  expect(await x.items()).toEqual([]);
  await x.alice.tasks.update(x.task.entityId, { status: "completed" });
  await x.alice.tasks.update(x.task.entityId, { status: "completed", title: "Done" });
  expect((await x.reload(watch)).eventsMatched).toBe(1);
  const revised = await x.run((db) =>
    updateSubscription(db, watch, { taskStatus: "in_review" }, "owner"),
  );
  expect(revised).toMatchObject({
    filter: { taskStatus: "in_review", groups: ["progress"] },
    revision: watch.revision + 1,
  });
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
  await x.alice.tasks.update(x.task.entityId, { status: "in_review" });
  expect((await x.reload(watch)).eventsMatched).toBe(2);
});

async function refused(work: Promise<unknown>, message: string) {
  const error = await rejection(work);
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe(message);
}

test("an agent subscribes at once", async () => {
  const x = await subscriptionFixture(f);
  const record = { scope: "record" as const, recordId: x.task.entityId, instructions: "Watch." };
  const created = await x.subscribe(record, "agent");
  expect(created).toMatchObject({
    status: "active",
    createdBy: "agent",
    filter: {
      groups: ["lifecycle", "responsibility", "progress", "content", "related", "comments"],
    },
    destinationConversationId: x.dm.id,
  });
});

test("instructions longer than the limit are refused on subscribe and on update", async () => {
  const x = await subscriptionFixture(f);
  const record = { scope: "record" as const, recordId: x.task.entityId };
  const tooLong = "x".repeat(subscriptionLimits.instructions + 1);
  const message = `Keep instructions to ${subscriptionLimits.instructions} characters or fewer.`;
  await refused(x.subscribe({ ...record, instructions: tooLong }, "agent"), message);
  const created = await x.subscribe({ ...record, instructions: "Watch." }, "agent");
  await refused(
    x.run((tx) => updateSubscription(tx, created, { instructions: tooLong }, "owner")),
    message,
  );
  const [row] = await f.db
    .select({ instructions: agentSubscriptions.instructions })
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.id, created.id));
  expect(row).toEqual({ instructions: "Watch." });
});

test("the same target returns the existing subscription, and each agent has a limit", async () => {
  const x = await subscriptionFixture(f);
  const first = await x.subscribe(
    { scope: "type", recordTypes: ["task", "company"], instructions: "A" },
    "agent",
  );
  const again = await x.subscribe(
    { scope: "type", recordTypes: ["company", "task"], instructions: "B" },
    "agent",
  );
  expect(again.id).toBe(first.id);
  expect(again.instructions).toBe("A");

  await f.db.insert(agentSubscriptions).values(
    Array.from({ length: subscriptionLimits.perAgent - 1 }, () => ({
      ...x.agentRef,
      scope: "type" as const,
      entityTypes: ["project" as const],
      filter: {
        groups: ["lifecycle" as const],
        changedFields: [],
        taskStatus: null,
        rootMessagesOnly: false,
      },
      status: "active" as const,
      createdBy: "agent" as const,
      instructions: "Filler",
      destinationConversationId: x.dm.id,
    })),
  );
  const error = await rejection(
    x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "One more" }, "agent"),
  );
  expect(error).toBeInstanceOf(ValidationError);
});

test("concurrent subscriptions to the same target return the same saved subscription", async () => {
  const x = await subscriptionFixture(f);
  const input = { scope: "record" as const, recordId: x.task.entityId, instructions: "Watch." };
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const creating = f.db.transaction(async (tx) => {
    const result = await createSubscription(tx, { ...x.agentRef, kind: "harness" }, input, "agent");
    held.resolve(await backendOf(tx));
    await release.promise;
    return result.subscription;
  });
  let raced: ReturnType<typeof x.subscribe> | undefined;
  try {
    const holder = await held.promise;
    raced = x.subscribe(input, "agent");
    await untilBlockedBy(holder, raced);
  } finally {
    release.resolve();
    await creating;
  }
  const first = await creating;
  expect((await raced).id).toBe(first.id);
  const rows = await f.db
    .select({ id: agentSubscriptions.id })
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.scopeEntityId, x.task.entityId));
  expect(rows).toEqual([{ id: first.id }]);
});

test("an agent cannot subscribe to a record its owner cannot read, nor resume its owner's pause", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const hidden = await bob.projects.create({ name: "Bob's own" });
  expect(
    await rejection(
      x.subscribe({ scope: "container", recordId: hidden.entityId, instructions: "Spy" }, "agent"),
    ),
  ).toBeInstanceOf(AccessDeniedError);

  const created = await x.subscribe(
    { scope: "record", recordId: x.task.entityId, instructions: "Watch." },
    "agent",
  );
  const paused = await x.run((tx) => updateSubscription(tx, created, { paused: true }, "owner"));
  expect(paused).toMatchObject({ status: "paused", pauseReason: "owner" });
  expect(
    await rejection(x.run((tx) => updateSubscription(tx, paused, { paused: false }, "agent"))),
  ).toBeInstanceOf(ValidationError);
});

test("an agent subscribes once to a channel or group its owner sees, with no event filter", async () => {
  const x = await conversationSubscriptionFixture(f);
  const created = await x.subscribeTo(x.channel.id, {}, "agent");
  expect(created).toMatchObject({
    scope: "conversation",
    scopeConversationId: x.channel.id,
    scopeEntityId: null,
    entityTypes: [],
    filter: { groups: ["comments"], changedFields: [] },
  });
  const again = await x.subscribeTo(x.channel.id, { instructions: "Other" }, "agent");
  expect(again).toMatchObject({ id: created.id, instructions: "Follow the channel." });

  await refused(x.subscribeTo(x.channel.id, { groups: ["content"] }), conversationFilterRefused);
  await refused(
    x.subscribeTo(x.channel.id, { changedFields: ["title"] }),
    conversationFilterRefused,
  );
  await refused(
    x.run((tx) => updateSubscription(tx, created, { groups: ["comments"] }, "owner")),
    conversationFilterRefused,
  );
});

test("an agent cannot subscribe to a direct conversation, a discussion or a channel its owner cannot see", async () => {
  const x = await conversationSubscriptionFixture(f);
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const discussion = await x.alice.tasks.ensureDiscussion(x.task.entityId);
  for (const conversationId of [dm.id, x.dm.id, discussion])
    await refused(x.subscribeTo(conversationId), conversationKindRefused);
  const closed = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "closed",
    private: true,
  });
  expect(await rejection(x.subscribeTo(closed.id, {}, "agent"))).toBeInstanceOf(AccessDeniedError);
});

test("deleting a conversation removes the subscriptions to it", async () => {
  const x = await conversationSubscriptionFixture(f);
  const subscription = await x.subscribeTo();
  await f.db.delete(messagingConversations).where(eq(messagingConversations.id, x.channel.id));
  expect(
    await f.db.select().from(agentSubscriptions).where(eq(agentSubscriptions.id, subscription.id)),
  ).toEqual([]);
});

test("deleting a watched thread removes its subscription and drops queued events before channel archive", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "alice" }, "Review");
  const watch = await x.subscribeTo(x.channel.id, { threadId: root.id });
  await x.post({ userId: "bob" }, "Please check", root.id);
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);

  await f.messaging("alice").deleteMessage(root.id);
  await f.messaging("alice").setChannelArchived(x.channel.id, true);

  expect(await x.reload(watch)).toBeUndefined();
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
});

test("deleting a report destination removes the record subscription and drops queued events", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const root = await x.post({ userId: "alice" }, "Report here");
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch.",
    destination: { conversationId: x.channel.id, threadId: root.id },
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Ready" });
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);

  await f.messaging("alice").deleteMessage(root.id);

  expect(await x.reload(watch)).toBeUndefined();
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
});

test("deleting a reply and archiving its channel preserve subscriptions to the live thread", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "alice" }, "Review");
  const watch = await x.subscribeTo(x.channel.id, { threadId: root.id });
  const reply = await x.post({ userId: "alice" }, "More detail", root.id);

  await f.messaging("alice").deleteMessage(reply.id);
  await f.messaging("alice").setChannelArchived(x.channel.id, true);

  expect(await x.reload(watch)).toMatchObject({ id: watch.id, status: "active" });
});

test("deleting an agent removes its subscriptions", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "Watch." });
  await x.run((tx) => endDeletedAgentWork(tx, x.agent.agentId));
  expect(
    await f.db
      .select()
      .from(agentSubscriptions)
      .where(eq(agentSubscriptions.userAgentId, x.agent.agentId)),
  ).toEqual([]);
});
