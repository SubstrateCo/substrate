import { AccessDeniedError } from "../../errors";
import { user, userAgents, messagingMessages } from "../../schema";
import { agentWorkFixture } from "../../testing/agent-work/agent-work";
import { insertAgentActor } from "../../testing/agent-work/agents";
import { threadTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { createContextService } from "../context/service";
import { createMessagingService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("only the agent's owner sees which turn published an agent reply", async () => {
  const { alice, bob, call, turn: contextOf } = await agentWorkFixture(f);
  const channel = await alice.createConversation({
    kind: "channel",
    name: "team",
    emails: ["bob@example.com"],
  });
  const root = await alice.sendMessage(channel.id, "Status?");
  const turn = threadTurn(channel.id, root.id);
  const reply = await call("reply", { requestId: crypto.randomUUID(), body: "On track" }, turn);
  const { turnId } = await contextOf(turn);
  const seen = async (reader: typeof alice) =>
    (await reader.listMessages(channel.id, root.id)).find(
      (message) => message.id === reply.messageId,
    );
  expect((await seen(alice))?.originTurnId).toBe(turnId);
  const member = await seen(bob);
  expect(member?.body).toBe("On track");
  expect(member?.originTurnId).toBeNull();
  const target = (userId: string) =>
    createContextService(f.db, { userId, organizationId: f.orgA }).messageTarget(
      channel.id,
      reply.messageId,
    );
  expect((await target("alice")).message.originTurnId).toBe(turnId);
  expect((await target("bob")).message.originTurnId).toBeNull();
});

test("agent messages retain agent authorship and use their owner's conversation access", async () => {
  await f.db.update(user).set({ emailVerified: true });
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Research",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  const actor = await insertAgentActor(f.db, {
    organizationId: f.orgA,
    userAgentId: agent!.id,
  });
  const human = createMessagingService(f.db, { organizationId: f.orgA, userId: "alice" });
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const privateChannel = await human.createConversation({
    kind: "channel",
    name: "private",
    private: true,
  });
  const chat = createMessagingService(f.db, {
    organizationId: f.orgA,
    userId: "alice",
    actorEntityId: actor.entityId,
  });
  const requestId = crypto.randomUUID();
  const root = await human.sendMessage(channel.id, "Question");
  const privateRoot = await human.sendMessage(privateChannel.id, "Private question");
  const sent = await chat.sendMessage(channel.id, "agent work", root.id, requestId);
  expect(sent.authorType).toBe("agent");
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, sent.id));
  expect(stored).toMatchObject({ authorActorEntityId: actor.entityId });
  expect((await human.listMessages(channel.id, root.id))[0]).toMatchObject({
    authorName: "Research",
    authorType: "agent",
    authorExternal: false,
  });
  expect((await chat.sendMessage(channel.id, "agent work", root.id, requestId)).id).toBe(sent.id);
  expect(
    (await chat.sendMessage(privateChannel.id, "owner access", privateRoot.id)).authorType,
  ).toBe("agent");

  const bobsChannel = await createMessagingService(f.db, {
    organizationId: f.orgA,
    userId: "bob",
  }).createConversation({ kind: "channel", name: "bob-only", private: true });
  expect(
    await rejection(chat.sendMessage(bobsChannel.id, "no", crypto.randomUUID())),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await chat.listConversations()).map((item) => item.id)).not.toContain(bobsChannel.id);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, agent!.id));
  expect(await rejection(chat.sendMessage(channel.id, "disabled"))).toBeInstanceOf(
    AccessDeniedError,
  );
});
