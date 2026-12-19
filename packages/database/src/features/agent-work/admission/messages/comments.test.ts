import { agentWorkItems } from "../../../../schema";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { createMessagingService } from "../../../messaging/service";
import { claimThreadReply } from "./decision";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("task comments subscriptions hear only their fixed source thread and require channel access too", async () => {
  const x = await subscriptionFixture(f);
  const channel = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "private-bugs", private: true });
  const root = await f.messaging("bob").sendMessage(channel.id, "Bug report");
  const other = await f.messaging("bob").sendMessage(channel.id, "Unrelated report");
  await f.messaging("bob").addMembers(channel.id, ["alice@example.com"]);
  const task = await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    projectEntityId: x.project.entityId,
    title: "Fix report",
    messageId: root.id,
    useSourceThreadAsDiscussion: true,
  });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["comments"],
    instructions: "Watch this bug's discussion.",
  });
  await f.messaging("bob").sendMessage(channel.id, "Unrelated comment", other.id);
  expect(await x.items()).toEqual([]);
  const reply = await f.messaging("bob").sendMessage(channel.id, "Reproduced", root.id);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id, messageIds: [reply.id] }),
  ]);
  await f.messaging("bob").removeMember(channel.id, f.alice);
  await f.messaging("bob").sendMessage(channel.id, "Private update after revocation", root.id);
  expect((await x.reload(subscription)).eventsMatched).toBe(1);
});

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
      revision: 1,
      subscriptionId,
      activityIds: [],
      messageIds: [first.id, second.id],
      more: 0,
    })),
  );
  expect(await x.reload(record)).toMatchObject({ eventsMatched: 2 });
});

test("self and unanchored peer comments cannot advance a standing instruction", async () => {
  const x = await discussed();
  const root = await x.comment("alice", "Notes go here");
  await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["comments"],
    standing: true,
    instructions: "Follow the discussion.",
  });
  const other = await ownedAgent(f, "bob", "Other");
  await f
    .messaging("alice", f.orgA, x.agent.actorId)
    .sendMessage(x.discussion, "My own note", root.id);
  await f
    .messaging("bob", f.orgA, other.actorId)
    .sendMessage(x.discussion, "Another agent's note", root.id);
  expect(await x.items()).toEqual([]);
});

test("an owner's discussion mention suppresses a watch but preserves a standing instruction", async () => {
  const x = await discussed();
  await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["comments"],
    instructions: "Follow the discussion.",
  });
  const standing = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    groups: ["comments"],
    standing: true,
    instructions: "Summarize each comment.",
  });
  await f.messaging("alice").addAgent(x.discussion, x.agent.agentId);
  const comment = await x.comment("alice", `@[agent:${x.agent.actorId}] what do you think?`);
  const items = await f.db.select().from(agentWorkItems);
  expect(items.map((item) => item.source).sort()).toEqual(["owner_message", "subscription_event"]);
  expect(items.find((item) => item.source === "subscription_event")?.sourceRef).toMatchObject({
    subscriptionId: standing.id,
    messageIds: [comment.id],
  });
});

test("a non-shared deferred thread reply still reaches an observer's task comments subscription", async () => {
  const x = await subscriptionFixture(f);
  const channel = await f.messaging("bob").createConversation({ kind: "channel", name: "bugs" });
  const root = await f.messaging("bob").sendMessage(channel.id, "Bug report");
  const task = await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    projectEntityId: x.project.entityId,
    title: "Track bug",
    messageId: root.id,
    useSourceThreadAsDiscussion: true,
  });
  const observer = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["comments"],
    instructions: "Watch bug comments.",
  });
  const bobAgent1 = await ownedAgent(f, "bob", "Researcher");
  const bobAgent2 = await ownedAgent(f, "bob", "Reviewer");
  for (const member of [bobAgent1, bobAgent2]) {
    await f.messaging("bob").addAgent(channel.id, member.agentId);
    await createMessagingService(f.db, {
      userId: "bob",
      organizationId: f.orgA,
      actorEntityId: member.actorId,
    }).sendMessage(channel.id, "Ready", root.id);
  }
  const reply = await f.messaging("bob").sendMessage(channel.id, "Reproduced on staging", root.id);
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.agents).toHaveLength(2);
  await claim!.complete(0);
  expect((await x.items()).map((item) => item.sourceRef)).toContainEqual(
    expect.objectContaining({ subscriptionId: observer.id, messageIds: [reply.id] }),
  );
});

test("an unchosen classifier candidate still receives comments through its task subscription", async () => {
  const x = await subscriptionFixture(f);
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "shared-bugs", emails: ["bob@example.com"] });
  const root = await f.messaging("bob").sendMessage(channel.id, "Bug report");
  await f.messaging("alice").addAgent(channel.id, x.agent.agentId);
  const task = await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    projectEntityId: x.project.entityId,
    title: "Fix shared bug",
    messageId: root.id,
    useSourceThreadAsDiscussion: true,
  });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["comments"],
    instructions: "Watch bug comments.",
  });
  await createMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: x.agent.actorId,
  }).sendMessage(channel.id, "Initial triage", root.id);
  const reply = await f
    .messaging("alice")
    .sendMessage(channel.id, "Status update for the team", root.id);
  const claim = await claimThreadReply(f.db);
  expect(claim?.messageId).toBe(reply.id);
  expect(claim?.candidateIds).toContain(x.agent.actorId);
  await claim!.complete("none");
  expect((await x.items()).map((item) => item.sourceRef)).toContainEqual(
    expect.objectContaining({ subscriptionId: subscription.id, messageIds: [reply.id] }),
  );
});
