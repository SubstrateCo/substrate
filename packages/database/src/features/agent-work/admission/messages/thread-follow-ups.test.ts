import { agentSessions, agentWorkItems, userAgents } from "../../../../schema";
import { agentWorkFixture } from "../../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { createMessagingService } from "../../../messaging/service";
import { claimThreadReply } from "./decision";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("two agent authors: one decision for the reply, no early work, no stale or duplicate delivery", async () => {
  const x = await agentWorkFixture(f);
  const second = await ownedAgent(f, "alice", "Editor");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Draft" });
  const root = await x.alice.sendMessage(channel.id, "Draft");
  for (const agent of [x.agent, second]) {
    await x.alice.addAgent(channel.id, agent.agentId);
    await createMessagingService(f.db, {
      ...x.agentIdentity,
      actorEntityId: agent.actorId,
    }).sendMessage(channel.id, "Ready", root.id);
  }
  const reply = await x.alice.sendMessage(channel.id, "Edit it", root.id);
  expect(await messageWakes(reply.id)).toEqual([]);
  const claims = await Promise.all([claimThreadReply(f.db), claimThreadReply(f.db)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const decision = claims.find(Boolean)!;
  await decision.complete(decision.packet!.agents.indexOf("Editor"));
  await decision.complete(0);
  expect((await messageWakes(reply.id)).map((item) => item.userAgentId)).toEqual([second.agentId]);
  const moved = await x.alice.sendMessage(channel.id, "Edit the last line", root.id);
  const oldHome = await claimThreadReply(f.db);
  expect(oldHome?.packet?.reply).toBe("Edit the last line");
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, second.agentId));
  await oldHome!.complete(oldHome!.packet!.agents.indexOf("Editor"));
  expect(await messageWakes(moved.id)).toEqual([]);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: second.device.id })
    .where(eq(userAgents.id, second.agentId));
  const stale = await x.alice.sendMessage(channel.id, "Edit again", root.id);
  const pending = await claimThreadReply(f.db);
  expect(pending?.packet?.reply).toBe("Edit again");
  await x.bob.sendMessage(channel.id, "I can help", root.id);
  await pending!.complete(0);
  expect(await messageWakes(stale.id)).toEqual([]);
});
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

test("a sole agent receives one owner follow-up without a session or explicit mention", async () => {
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
  expect((await messageWakes(followUp.id)).map((item) => item.userAgentId)).toEqual([
    x.agent.agentId,
  ]);
  await x.bob.sendMessage(channel.id, "I have a question", root.id);
  const shared = await x.alice.sendMessage(channel.id, "Go ahead", root.id);
  expect(await messageWakes(shared.id)).toEqual([]);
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
