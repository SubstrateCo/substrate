import { agentSessions, agentWorkItems } from "../../../../schema";
import { agentWorkFixture } from "../../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { createAgentRepository } from "../../../agents/repository";
import { createMessagingService } from "../../../messaging/service";
import { expect, test } from "bun:test";

const f = setupDatabase();
const messageWakes = async (id: string) =>
  (await f.db.select().from(agentWorkItems)).filter(
    (item) => "messageId" in item.sourceRef && item.sourceRef.messageId === id,
  );

test("a general owner follow-up wakes nobody; a mention wakes only the named agent", async () => {
  const x = await agentWorkFixture(f);
  const second = await ownedAgent(f, "alice", "Second");
  const observer = await ownedAgent(f, "alice", "Observer");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  for (const agent of [x.agent, second, observer])
    await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] @[agent:${second.actorId}] Research`,
  );
  const followUp = await x.alice.sendMessage(channel.id, "What about funding?", root.id);
  expect(await messageWakes(followUp.id)).toEqual([]);
  const targeted = await x.alice.sendMessage(
    channel.id,
    `@[agent:${second.actorId}] Investors only`,
    root.id,
  );
  expect((await messageWakes(targeted.id)).map((wake) => wake.userAgentId)).toEqual([
    second.agentId,
  ]);
  const anotherRoot = await x.alice.sendMessage(channel.id, "New topic");
  const unrelated = await x.alice.sendMessage(
    channel.id,
    "Do not activate the council",
    anotherRoot.id,
  );
  expect(await messageWakes(unrelated.id)).toEqual([]);
  const agentReply = await createMessagingService(f.db, x.agentIdentity).sendMessage(
    channel.id,
    `@[agent:${second.actorId}] My findings`,
    root.id,
  );
  expect(await messageWakes(agentReply.id)).toEqual([]);
});

test("a published reply does not make later owner thread messages wake the agent", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Research`);
  await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Done" },
    threadTurn(channel.id, root.id),
  );
  await f.db.delete(agentSessions);
  const followUp = await x.alice.sendMessage(channel.id, "And investors?", root.id);
  expect(await messageWakes(followUp.id)).toEqual([]);
  await createAgentRepository(f.db, "alice").saveTriggers({
    agentId: x.agent.agentId,
    triggers: [{ kind: "thread_reply", enabled: false }],
  });
  const disabled = await x.alice.sendMessage(channel.id, "Another follow-up", root.id);
  expect(await messageWakes(disabled.id)).toEqual([]);
});

test("another person's mention or follow-up never starts the owner's agent, even in a joined thread", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Research`);
  expect(await messageWakes(root.id)).toHaveLength(1);
  const mention = await x.bob.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Hi`);
  const followUp = await x.bob.sendMessage(channel.id, "And investors?", root.id);
  expect(await messageWakes(mention.id)).toEqual([]);
  expect(await messageWakes(followUp.id)).toEqual([]);
});
