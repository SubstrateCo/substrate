import { agentWorkItems, messagingParticipants } from "../../../schema";
import { ownedAgent } from "../../../testing/agents";
import { setupDatabase } from "../../../testing/database";
import { subscriptionFixture } from "../../../testing/subscriptions";
import { updateSubscription } from "../subscriptions/subscriptions";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function discussed() {
  const x = await subscriptionFixture(f);
  await x.alice.permissions.grant({
    entityId: x.project.entityId,
    actorEntityId: f.bob,
    level: "comment",
  });
  const discussion = await x.alice.tasks.ensureDiscussion(x.task.entityId);
  const comment = (author: string, body = "Looks good") =>
    f.messaging(author).sendMessage(discussion, body);
  return { ...x, discussion, comment };
}

test("a comment in a record's discussion reaches comments subscriptions that cover the record", async () => {
  const x = await discussed();
  const record = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["comments"],
    instructions: "Tell me what people say on the launch task.",
  });
  const container = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    groups: ["comments"],
    instructions: "Follow the launch discussions.",
  });
  // Covers the record, but does not listen to comments.
  await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Watch task edits.",
  });
  const first = await x.comment("bob");
  const second = await x.comment("bob", "One more thing");
  expect(
    (await x.items())
      .map((item) => item.sourceRef)
      .sort((left, right) =>
        left.source === "subscription_event" && right.source === "subscription_event"
          ? left.subscriptionId.localeCompare(right.subscriptionId)
          : 0,
      ),
  ).toEqual(
    [record.id, container.id].sort().map((subscriptionId) => ({
      source: "subscription_event",
      subscriptionId,
      activityIds: [],
      messageIds: [first.id, second.id],
      more: 0,
    })),
  );
  expect(await x.reload(record)).toMatchObject({ eventsMatched: 2 });
});

test("a comment by the subscribed agent, or by another agent the owner did not include, matches nothing", async () => {
  const x = await discussed();
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["comments"],
    instructions: "Follow the discussion.",
  });
  const other = await ownedAgent(f, "bob", "Other");
  await f.messaging("alice", f.orgA, x.agent.actorId).sendMessage(x.discussion, "My own note");
  const byOther = await f
    .messaging("bob", f.orgA, other.actorId)
    .sendMessage(x.discussion, "Another agent's note");
  expect(await x.items()).toEqual([]);

  await x.run((tx) => updateSubscription(tx, subscription, { includeAgents: true }, "owner"));
  const again = await f
    .messaging("bob", f.orgA, other.actorId)
    .sendMessage(x.discussion, "Another agent's second note");
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id, messageIds: [again.id] }),
  ]);
  expect(byOther.id).not.toBe(again.id);
});

test("a discussion message wakes the agent only through its subscription, once", async () => {
  const x = await discussed();
  await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["comments"],
    instructions: "Follow the discussion.",
  });
  // The agent is a member, and its owner mentions it: a discussion still wakes it only once,
  // through its subscription.
  await f.db.insert(messagingParticipants).values({
    conversationId: x.discussion,
    organizationId: f.orgA,
    actorEntityId: x.agent.actorId,
    actorType: "agent",
  });
  await x.comment("alice", `@[agent:${x.agent.actorId}] what do you think?`);
  const items = await f.db.select().from(agentWorkItems);
  expect(items.map((item) => item.source)).toEqual(["subscription_event"]);
});
