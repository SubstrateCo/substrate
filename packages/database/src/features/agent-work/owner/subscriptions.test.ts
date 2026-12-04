import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentTurns, agentWorkItems, userAgents } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { insertTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { finishTurn } from "../host/lifecycle/finish";
import { approveProposalInTransaction, declineProposalInTransaction } from "../requests/decisions";
import { setupReviewBody } from "../subscriptions/review/review";
import { requestSubscriptionReview } from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("the owner sets any level and other agents' changes, then pauses and deletes the subscription", async () => {
  const x = await subscriptionFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const { result: created } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "record",
    recordId: x.task.entityId,
    events: ["progress"],
    includeAgents: true,
    level: "act",
    instructions: "Move the launch along.",
  });
  expect(created).toMatchObject({
    scope: "record",
    scopeRecord: { id: x.task.entityId, entityType: "task", title: "Ship" },
    groups: ["progress"],
    includeAgents: true,
    level: "act",
    status: "active",
    createdBy: "owner",
  });
  expect((await owner.updateSubscription(created.id, { level: "observe" })).result).toMatchObject({
    level: "observe",
  });
  expect(
    (await owner.updateSubscription(created.id, { level: "propose", paused: true })).result,
  ).toMatchObject({ level: "propose", status: "paused", pauseReason: "owner" });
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
  expect(await rejection(bob.updateSubscription(subscription.id, { level: "act" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(bob.deleteSubscription(subscription.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(bob.requestSubscriptionReview(x.agent.agentId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await x.reload(subscription)).toMatchObject({ level: "report", status: "active" });
});

test("a view counts its turns and decided proposals of the last 30 days", async () => {
  const x = await subscriptionFixture(f);
  const second = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Two" });
  const subscription = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    level: "propose",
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
  // Both proposals came from one more turn; the turn from 31 days ago does not count.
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
  // A second click in the same minute queues nothing more.
  expect(await request()).toEqual({ itemId: null });

  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  const disabled = await rejection(request());
  expect(disabled).toBeInstanceOf(ValidationError);
  expect(disabled.message).toContain("Turn the agent on");
});
