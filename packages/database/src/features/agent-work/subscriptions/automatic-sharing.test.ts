import { AccessDeniedError } from "../../../errors";
import { agentSubscriptions, agentWorkItems, messagingMessages } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { connectOrganizations } from "../../../testing/messaging";
import { rejection } from "../../../testing/rejection";
import { createSharingService } from "../../messaging/sharing/service";
import { ensureThreadFollow } from "./automatic";
import { subscriptionEventBodies } from "./events/delivery";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const x = await conversationSubscriptionFixture(f);
  const host = f.messaging("outsider", f.orgB);
  const channel = await host.createConversation({ kind: "channel", name: "Partner support" });
  await connectOrganizations(f.db, f.orgB, f.orgA);
  const sharing = createSharingService(f.db, { userId: "outsider", organizationId: f.orgB });
  await sharing.shareWithOrganization(channel.id, f.orgA);
  await f.messaging("alice").joinConversation(channel.id);
  await f.messaging("alice").addAgent(channel.id, x.agent.agentId);
  const mention = () =>
    f.messaging("alice").sendMessage(channel.id, `@[agent:${x.agent.actorId}] investigate`);
  return { ...x, host, channel, sharing, mention };
}

test("a partner owner mention saves the message, queues the agent, and follows replies", async () => {
  const x = await fixture();
  const root = await x.mention();
  expect(
    await f.db
      .select({ id: messagingMessages.id })
      .from(messagingMessages)
      .where(eq(messagingMessages.id, root.id)),
  ).toEqual([{ id: root.id }]);
  const [follow] = await f.db.select().from(agentSubscriptions);
  expect(follow).toMatchObject({
    organizationId: f.orgA,
    userAgentId: x.agent.agentId,
    scopeConversationId: x.channel.id,
    scopeThreadId: root.id,
    destinationConversationId: x.channel.id,
  });
  expect(
    await f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "owner_message")),
  ).toMatchObject([{ userAgentId: x.agent.agentId, sourceRef: { messageId: root.id } }]);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect(await owner.listSubscriptions(x.agent.agentId)).toMatchObject([
    { scopeConversation: { id: x.channel.id, title: "Partner support" } },
  ]);
  const sent = await x.post(
    { userId: "alice", actorEntityId: x.agent.actorId },
    "I can reply in the partner channel.",
    root.id,
    x.channel.id,
  );
  expect(sent).toMatchObject({
    conversationId: x.channel.id,
    authorActorEntityId: x.agent.actorId,
    threadId: root.id,
  });
  const reply = await x.host.sendMessage(x.channel.id, "More evidence", root.id);
  const items = await x.items();
  expect(items).toMatchObject([
    { organizationId: f.orgA, userAgentId: x.agent.agentId, sourceRef: { messageIds: [reply.id] } },
  ]);
  expect([...(await subscriptionEventBodies(f.db, items)).values()][0]).toContain(reply.id);
});

test("a shared thread delivers to followers in each agent's own organization", async () => {
  const x = await fixture();
  const hostAgent = await ownedAgent(f, "outsider", "Partner agent", f.orgB);
  await x.host.addAgent(x.channel.id, hostAgent.agentId);
  const root = await x.mention();
  await x.host.sendMessage(x.channel.id, `@[agent:${hostAgent.actorId}] investigate too`, root.id);
  const reply = await x.host.sendMessage(x.channel.id, "Evidence for both agents", root.id);
  const items = (await x.items()).filter(
    (item) =>
      item.sourceRef.source === "subscription_event" &&
      item.sourceRef.messageIds.includes(reply.id),
  );
  expect(items).toHaveLength(2);
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        organizationId: f.orgA,
        userAgentId: x.agent.agentId,
        sourceRef: expect.objectContaining({ messageIds: expect.arrayContaining([reply.id]) }),
      }),
      expect.objectContaining({
        organizationId: f.orgB,
        userAgentId: hostAgent.agentId,
        sourceRef: expect.objectContaining({ messageIds: expect.arrayContaining([reply.id]) }),
      }),
    ]),
  );
});

test("disconnecting sharing hides queued evidence and stops new thread delivery", async () => {
  const x = await fixture();
  const root = await x.mention();
  const reply = await x.host.sendMessage(x.channel.id, "Evidence before disconnect", root.id);
  const items = await x.items();
  expect(items).toHaveLength(1);
  await x.sharing.disconnect(x.channel.id, f.orgA);
  const bodies = [...(await subscriptionEventBodies(f.db, items)).values()];
  expect(bodies[0]).not.toContain(reply.id);
  expect(bodies[0]).toContain("None of these events is visible");
  const owner = await ownerAgentWork(f.db, x.owner);
  expect(await owner.listSubscriptions(x.agent.agentId)).toMatchObject([
    { scopeConversation: { id: x.channel.id, title: null } },
  ]);
  await x.host.sendMessage(x.channel.id, "Evidence after disconnect", root.id);
  expect((await x.items()).map((item) => item.id)).toEqual(items.map((item) => item.id));
  expect(
    await rejection(x.run((db) => ensureThreadFollow(db, x.agentRef, x.channel.id, root.id))),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an agent cannot start following an unshared partner channel", async () => {
  const x = await fixture();
  const channel = await x.host.createConversation({ kind: "channel", name: "Not shared" });
  const root = await x.host.sendMessage(channel.id, "Private to the partner workspace");
  expect(
    await rejection(x.run((db) => ensureThreadFollow(db, x.agentRef, channel.id, root.id))),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});
