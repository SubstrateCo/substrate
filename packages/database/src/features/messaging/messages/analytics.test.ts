import type { MessageAnalyticsFact } from "../../../core/analytics";
import { organizationConnections } from "../../../core/connections/schema";
import { commit, type Committed } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { workspaceContext } from "../../../core/session/workspace";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { approveFixtureParticipants } from "../../../testing/messaging";
import { recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { ensureDiscussion } from "../discussions";
import { messagingMessages, messagingParticipants } from "../schema";
import { createMessagingService } from "../service";
import { resolveMessageAnalytics, messageAppId } from "./analytics-read";
import { sendMessageAs } from "./messages";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

function messageFact(write: Committed<unknown>, event: MessageAnalyticsFact["event"]) {
  const fact = write.analytics?.find((item) => "kind" in item && item.event === event);
  if (!fact || !("kind" in fact)) throw new Error(`Missing ${event} fact`);
  return fact;
}

test("message app IDs follow the shared registry and core app IDs", () => {
  expect(messageAppId(null)).toBe("messages");
  expect(messageAppId("task")).toBe("tasks");
  expect(messageAppId("deal")).toBe("crm");
  expect(messageAppId("contact")).toBe("contacts");
  expect(messageAppId("company")).toBe("contacts");
  expect(messageAppId("contact_interaction")).toBe("interactions");
  expect(messageAppId("table_row")).toBe("tables");
});

test("sent messages count unique agents, not repeated mentions or people, and replay emits nothing", async () => {
  const a = await ownedAgent(f, "alice", "First");
  const b = await ownedAgent(f, "alice", "Second");
  const chat = (await f.forSession("alice")).messaging;
  const channel = (await chat.createConversation({ kind: "channel", name: "analytics" })).result;
  await chat.addAgent(channel.id, a.agentId);
  await chat.addAgent(channel.id, b.agentId);
  const body = `private-payload-secret @[agent:${a.actorId}] @[agent:${a.actorId}] @[agent:${b.actorId}] @[person:${f.bob}]`;
  const requestId = crypto.randomUUID();
  const sent = await chat.sendMessage(channel.id, body, undefined, requestId);
  const fact = messageFact(sent, "message_sent");
  expect(JSON.stringify(fact)).not.toContain("private-payload-secret");
  const recorded = recordQueries();
  const event = await resolveMessageAnalytics(recorded.db, fact);
  expect(recorded.queries).toHaveLength(1);
  expect(event).toMatchObject({
    event: "message_sent",
    userId: "alice",
    organizationId: f.orgA,
    properties: {
      sender_type: "human",
      channel_type: "channel",
      message_context: "messages",
      has_agent_reference: true,
      referenced_agent_count: 2,
      attachment_count: 0,
      is_cross_org: false,
      organization_ids: [f.orgA],
    },
  });
  if (event?.event !== "message_sent") throw new Error("Missing message event");
  expect(event.properties.referenced_agent_ids.toSorted()).toEqual(
    [a.agentId, b.agentId].toSorted(),
  );
  expect(
    (await chat.sendMessage(channel.id, body, undefined, requestId)).analytics,
  ).toBeUndefined();
});

for (const kind of ["channel", "group", "dm"] as const)
  test(`${kind} analytics include both orgs for messages from either side`, async () => {
    await f.verifyEmails();
    const conversation = await f.messaging("alice").createConversation({
      kind,
      name: kind === "channel" ? "cross-org" : undefined,
      emails: kind === "dm" ? ["outside@example.com"] : ["outside@example.com", "bob@example.com"],
    });
    await approveFixtureParticipants(f.db, conversation.id);
    for (const [userId, organizationId] of [
      ["alice", f.orgA],
      ["outsider", f.orgB],
    ] as const) {
      const chat = (await f.forSession(userId, organizationId)).messaging;
      const sent = await chat.sendMessage(conversation.id, "shared");
      expect(await resolveMessageAnalytics(f.db, messageFact(sent, "message_sent"))).toMatchObject({
        organizationId,
        properties: {
          is_cross_org: true,
          organization_ids: [f.orgA, f.orgB],
          conversation_organization_id: f.orgA,
        },
      });
      const edited = await chat.editMessage(sent.result.id, "updated");
      expect(
        await resolveMessageAnalytics(f.db, messageFact(edited, "message_edited")),
      ).toMatchObject({
        properties: { is_cross_org: true, organization_ids: [f.orgA, f.orgB] },
      });
      const deleted = await chat.deleteMessage(sent.result.id);
      expect(
        await resolveMessageAnalytics(f.db, messageFact(deleted, "message_deleted")),
      ).toMatchObject({
        properties: { is_cross_org: true, organization_ids: [f.orgA, f.orgB] },
      });
    }
  });

test("pending, departed and disconnected external participants do not make host messages cross-org", async () => {
  await f.verifyEmails();
  const conversation = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "sharing-state",
    emails: ["outside@example.com"],
  });
  await f.db
    .update(messagingParticipants)
    .set({ consentedAt: null })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.organizationId, f.orgB),
      ),
    );
  const chat = (await f.forSession("alice")).messaging;
  const pending = await chat.sendMessage(conversation.id, "pending invitation");
  expect(await resolveMessageAnalytics(f.db, messageFact(pending, "message_sent"))).toMatchObject({
    properties: { is_cross_org: false, organization_ids: [f.orgA] },
  });
  await approveFixtureParticipants(f.db, conversation.id);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.organizationId, f.orgB),
      ),
    );
  const left = await chat.sendMessage(conversation.id, "departed");
  expect(await resolveMessageAnalytics(f.db, messageFact(left, "message_sent"))).toMatchObject({
    properties: { is_cross_org: false, organization_ids: [f.orgA] },
  });
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: null })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.organizationId, f.orgB),
      ),
    );
  await f.db.update(organizationConnections).set({ disconnectedAt: new Date() });
  const disconnected = await chat.sendMessage(conversation.id, "revoked");
  expect(
    await resolveMessageAnalytics(f.db, messageFact(disconnected, "message_sent")),
  ).toMatchObject({
    properties: { is_cross_org: false, organization_ids: [f.orgA] },
  });
});

test("edits and cascade deletes preserve each author's identity without incrementing sent volume", async () => {
  await f.verifyEmails();
  const alice = (await f.forSession("alice")).messaging;
  const bob = (await f.forSession("bob")).messaging;
  const channel = (await alice.createConversation({ kind: "channel", name: "edits" })).result;
  const root = (await alice.sendMessage(channel.id, "root")).result;
  const reply = (await bob.sendMessage(channel.id, "reply", root.id)).result;
  const edited = await alice.editMessage(root.id, "updated");
  expect(edited.analytics?.map((item) => item.event)).toEqual(["message_edited"]);
  expect((await alice.editMessage(root.id, "updated")).analytics).toBeUndefined();
  const deleted = await alice.deleteMessage(root.id);
  const events = await Promise.all(
    (deleted.analytics ?? []).flatMap((item) =>
      "kind" in item ? [resolveMessageAnalytics(f.db, item)] : [],
    ),
  );
  expect(events).toMatchObject([
    { event: "message_deleted", userId: "alice", properties: { message_id: root.id } },
    { event: "message_deleted", userId: "bob", properties: { message_id: reply.id } },
  ]);
});

test("a rolled-back savepoint discards message analytics with the message", async () => {
  await f.verifyEmails();
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "rollback" });
  const result = await commit(f.db, async (tx) => {
    await tx
      .transaction(async (child) => {
        await createMessagingService(child, {
          userId: "alice",
          organizationId: f.orgA,
        }).sendMessage(channel.id, "rolled back");
        throw new Error("rollback");
      })
      .catch(() => {});
  });
  expect(result.analytics).toBeUndefined();
  expect(
    await f.db
      .select()
      .from(messagingMessages)
      .where(eq(messagingMessages.conversationId, channel.id)),
  ).toEqual([]);
});

test("record discussions carry canonical app IDs, not a generic discussion category", async () => {
  await f.verifyEmails();
  const chat = (await f.forSession("alice")).messaging;
  for (const [type, app] of [
    ["task", "tasks"],
    ["deal", "crm"],
    ["contact", "contacts"],
  ] as const) {
    const discussion = await commit(f.db, async (tx) => {
      const ctx = new RepositoryContext(tx, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
        userId: "alice",
      });
      const record = await recordFixtures[type](ctx);
      return ensureDiscussion(ctx, record.entityId);
    });
    const sent = await chat.sendMessage(discussion.result, "discussion");
    expect(await resolveMessageAnalytics(f.db, messageFact(sent, "message_sent"))).toMatchObject({
      properties: { channel_type: "discussion", message_context: app, subject_entity_type: type },
    });
  }
});

test("agent messages identify the human owner, not an agent person profile", async () => {
  const agent = await ownedAgent(f);
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "agent" });
  await f.messaging("alice").addAgent(channel.id, agent.agentId);
  const scope = { userId: "alice", organizationId: f.orgA, actorEntityId: agent.actorId };
  const sent = await commit(f.db, async (tx) => {
    const { context } = await workspaceContext(tx, scope);
    return sendMessageAs(
      context,
      scope,
      {
        actor: { entityId: agent.actorId, type: "agent" },
        authorName: "Research",
      },
      { conversationId: channel.id, body: "agent reply" },
    );
  });
  expect(await resolveMessageAnalytics(f.db, messageFact(sent, "message_sent"))).toMatchObject({
    userId: "alice",
    organizationId: f.orgA,
    properties: { sender_type: "agent", agent_id: agent.agentId },
  });
});
