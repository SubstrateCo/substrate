import { subscriptionTiming } from "@substrate/contracts/agent-work";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentSubscriptions, agentTurns, agentWorkItems, userAgents } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { insertTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { finishTurn } from "../host/lifecycle/finish";
import { approveProposalInTransaction, declineProposalInTransaction } from "../requests/decisions";
import { admitSubscriptionMatches } from "../subscriptions/events/match";
import { setupReviewBody } from "../subscriptions/review/review";
import { requestSubscriptionReview, subscriptionViews } from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("the owner's status condition survives an unrelated edit and can be cleared", async () => {
  const x = await subscriptionFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const { result: created } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "record",
    recordId: x.task.entityId,
    standing: true,
    events: ["progress"],
    taskStatus: "completed",
    instructions: "Summarize the outcome.",
  });
  expect(created.taskStatus).toBe("completed");
  const { result: edited } = await owner.updateSubscription(created.id, {
    instructions: "Send a summary.",
  });
  expect(edited.taskStatus).toBe("completed");
  const { result: cleared } = await owner.updateSubscription(created.id, { taskStatus: null });
  expect(cleared.taskStatus).toBeNull();
  expect((await x.reload(created)).revision).toBe(3);
});

test("the owner sets other agents' changes, then pauses and deletes the subscription", async () => {
  const x = await subscriptionFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const { result: created } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "record",
    recordId: x.task.entityId,
    events: ["progress"],
    includeAgents: true,
    instructions: "Move the launch along.",
  });
  expect(created).toMatchObject({
    scope: "record",
    scopeRecord: { id: x.task.entityId, entityType: "task", title: "Ship" },
    groups: ["progress"],
    includeAgents: true,
    status: "active",
    createdBy: "owner",
  });
  expect(
    (await owner.updateSubscription(created.id, { instructions: "Watch only.", paused: true }))
      .result,
  ).toMatchObject({ instructions: "Watch only.", status: "paused", pauseReason: "owner" });
  expect(await owner.listSubscriptions(x.agent.agentId)).toHaveLength(1);
  await owner.deleteSubscription(created.id);
  expect(await owner.listSubscriptions(x.agent.agentId)).toEqual([]);
});

test("another person neither sees nor changes an agent's subscriptions", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch it.",
  });
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await rejection(bob.listSubscriptions(x.agent.agentId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bob.updateSubscription(subscription.id, { paused: true }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(bob.deleteSubscription(subscription.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(bob.requestSubscriptionReview(x.agent.agentId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await x.reload(subscription)).toMatchObject({ status: "active" });
});

test("the owner creates and changes a thread filter without changing its reporting destination", async () => {
  const x = await subscriptionFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "launch" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Report");
  const { result: created } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "conversation",
    conversationId: channel.id,
    threadId: root.id,
    instructions: "Watch this report.",
  });
  expect(created).toMatchObject({
    scopeThreadId: root.id,
    destination: { conversationId: x.dm.id, threadId: null },
  });
  expect(await owner.listSubscriptions(x.agent.agentId)).toEqual([created]);
  const { result: changed } = await owner.updateSubscription(created.id, { threadId: null });
  expect(changed).toMatchObject({
    scopeThreadId: null,
    destination: created.destination,
    instructions: created.instructions,
  });
});

test("a view counts its turns and decided proposals of the last 30 days", async () => {
  const x = await subscriptionFixture(f);
  const second = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Two" });
  const subscription = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    instructions: "Keep the launch tidy.",
  });
  const spec = x.turnIn(subscription);
  for (const outcome of ["replied", "silent", "silent"] as const) {
    const turn = await insertTurn(f.db, x.agent, spec);
    await x.run((tx) => finishTurn(tx, turn, { status: "completed", outcome }, null, new Date()));
  }
  const old = await insertTurn(f.db, x.agent, spec);
  await f.db
    .update(agentTurns)
    .set({ createdAt: new Date(Date.now() - 31 * 86_400_000) })
    .where(eq(agentTurns.id, old.id));
  const declined = await x.propose(
    "delete_records",
    { requestId: crypto.randomUUID(), recordType: "task", recordIds: [x.task.entityId] },
    spec,
  );
  await x.run((tx) => declineProposalInTransaction(tx, x.owner, declined));
  const approved = await x.propose(
    "archive_record",
    { requestId: crypto.randomUUID(), recordId: second.entityId, archived: true },
    spec,
  );
  await x.run((tx) => approveProposalInTransaction(tx, x.owner, approved));
  const owner = await ownerAgentWork(f.db, x.owner);
  const [view] = await owner.listSubscriptions(x.agent.agentId);
  expect(view!.figures).toEqual({
    turns: 4,
    replies: 1,
    silentTurns: 2,
    proposalsApproved: 1,
    proposalsDeclined: 1,
    eventsMatched: 0,
    eventsSkipped: 0,
  });
});

test("a view says when the queued run starts and what it waits for", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    instructions: "Watch the project.",
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const nextRun = async (now: Date) =>
    (await subscriptionViews(ctx, [await x.reload(subscription)], now))[0]!.nextRun;
  const match = async (now: Date) => {
    const current = await x.reload(subscription);
    await x.run((tx) =>
      admitSubscriptionMatches(
        tx,
        f.orgA,
        [
          {
            subscription: current,
            events: [{ activityId: crypto.randomUUID(), entityId: x.task.entityId }],
          },
        ],
        now,
      ),
    );
  };
  const start = Date.now();
  expect(await nextRun(new Date(start))).toBeNull();

  await match(new Date(start));
  const settles = new Date(start + subscriptionTiming.debounceMs);
  expect(await nextRun(new Date(start))).toEqual({
    startsAt: settles.toISOString(),
    waitingFor: "events",
  });
  expect((await nextRun(settles))?.waitingFor).toBe("agent");

  const [claimed] = await x.claim({}, settles);
  expect(await nextRun(settles)).toBeNull();
  await match(settles);
  expect((await nextRun(settles))?.waitingFor).toBe("running_turn");

  await f.db
    .update(agentTurns)
    .set({ status: "completed" })
    .where(eq(agentTurns.id, claimed!.turn.id));
  const burstFullAt = new Date(
    start + subscriptionTiming.burst * subscriptionTiming.refillMs.container,
  );
  await f.db
    .update(agentSubscriptions)
    .set({ burstFullAt })
    .where(eq(agentSubscriptions.id, subscription.id));
  await f.db
    .update(agentWorkItems)
    .set({ status: "dropped" })
    .where(eq(agentWorkItems.status, "pending"));
  await match(settles);
  expect(await nextRun(settles)).toEqual({
    startsAt: new Date(start + subscriptionTiming.refillMs.container).toISOString(),
    waitingFor: "rate_limit",
  });
});

test("the scope record keeps its type but loses its title when the owner can no longer open it", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const shared = await bob.projects.create({ name: "Bob's launch" });
  await bob.permissions.grant({ entityId: shared.entityId, actorEntityId: f.alice, level: "view" });
  await x.subscribe({ scope: "record", recordId: shared.entityId, instructions: "Watch it." });
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.listSubscriptions(x.agent.agentId))[0]!.scopeRecord).toEqual({
    id: shared.entityId,
    entityType: "project",
    title: "Bob's launch",
  });
  await bob.permissions.revoke({ entityId: shared.entityId, actorEntityId: f.alice });
  expect((await owner.listSubscriptions(x.agent.agentId))[0]!.scopeRecord).toEqual({
    id: shared.entityId,
    entityType: "project",
    title: null,
  });
});

test("the scope conversation keeps its kind but loses its title when the owner leaves it", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.messaging("bob");
  const channel = await bob.createConversation({
    kind: "channel",
    name: "deals",
    private: true,
    emails: ["alice@example.com"],
  });
  const owner = await ownerAgentWork(f.db, x.owner);
  const { result: created } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "conversation",
    conversationId: channel.id,
    includeAgents: true,
    instructions: "Tell me about new deals.",
  });
  expect(created).toMatchObject({
    scope: "conversation",
    scopeRecord: null,
    scopeConversation: { id: channel.id, kind: "channel", title: "deals" },
    includeAgents: true,
  });
  await bob.removeMember(channel.id, f.alice);
  expect((await owner.listSubscriptions(x.agent.agentId))[0]!.scopeConversation).toEqual({
    id: channel.id,
    kind: "channel",
    title: null,
  });
});

test("a setup review queues one background turn in the owner's direct conversation", async () => {
  const x = await subscriptionFixture(f);
  const now = new Date("2026-11-30T10:15:20Z");
  const request = () => x.run((tx) => requestSubscriptionReview(tx, x.owner, x.agent.agentId, now));
  const { itemId } = await request();
  const [item] = await f.db.select().from(agentWorkItems).where(eq(agentWorkItems.id, itemId!));
  expect(item).toMatchObject({
    source: "subscription_review",
    sourceRef: { source: "subscription_review", reason: "setup", period: "setup-2026-11-30T10:15" },
    body: setupReviewBody,
  });
  const [claimed] = await x.claim({}, new Date(Date.now() + 5_000));
  expect(claimed!.session).toMatchObject({
    kind: "dm",
    origin: { conversationId: x.dm.id, threadId: null },
  });
  expect(claimed!.turn.kind).toBe("unattended");
  expect(await request()).toEqual({ itemId: null });

  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  const disabled = await rejection(request());
  expect(disabled).toBeInstanceOf(ValidationError);
  expect(disabled.message).toContain("Turn the agent on");
});
