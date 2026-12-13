import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { createRepositories } from "../../../../repositories";
import { agentSessions, agentTurns, agentWorkItems, userAgents } from "../../../../schema";
import {
  agentWorkFixture,
  hostWork,
  ownerAgentWork,
} from "../../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { hostFixture } from "../../../../testing/agent-work/host";
import { threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { createMessagingService } from "../../../messaging/service";
import { reportSteer, steerTurn } from "../../host/steering/steer";
import { claimThreadReply } from "./decision";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function council(size = 2) {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  const root = await x.alice.sendMessage(channel.id, "Draft");
  const messages = [];
  for (let i = 0; i < size; i++) {
    const agent = i === 0 ? x.agent : await ownedAgent(f, "alice", `Editor ${i}`);
    await x.alice.addAgent(channel.id, agent.agentId);
    messages.push(
      await createMessagingService(f.db, {
        ...x.agentIdentity,
        actorEntityId: agent.actorId,
      }).sendMessage(channel.id, "Ready", root.id),
    );
  }
  const owner = await ownerAgentWork(f.db, x.owner);
  return {
    ...x,
    target: messages[1]!,
    send: (body: string, target?: string) =>
      x.alice.sendMessage(channel.id, body, root.id, crypto.randomUUID(), [], target),
    prompts: async () => (await owner.conversationWork(channel.id)).needsMentionMessageIds,
  };
}

test("disabling proactive assistance drops only inferred replies and rechecks in-flight decisions", async () => {
  const x = await council();
  const first = await x.send("Revise");
  const decision = await claimThreadReply(f.db);
  const index = decision!.packet!.agents.indexOf("Research");
  await decision!.complete(index);
  expect(await messageWakes(first.id)).toMatchObject([
    { status: "pending", sourceRef: { reason: "inferred" } },
  ]);
  const direct = await x.send(`@[agent:${x.agent.actorId}] Help`);
  const next = await x.send("Shorter");
  const pending = await claimThreadReply(f.db);
  const { agents } = await createRepositories(f.db).forOwnerSession(x.owner);
  await agents.saveTriggers({ agentId: x.agent.agentId, proactiveEnabled: false });
  await pending!.complete(index);
  expect(await messageWakes(first.id)).toMatchObject([{ status: "dropped" }]);
  expect(await messageWakes(direct.id)).toMatchObject([{ status: "pending" }]);
  expect(await messageWakes(next.id)).toEqual([]);
  expect(await x.prompts()).toContain(next.id);
});

test("a decision that ages out in flight prompts once without delivery or another assessment", async () => {
  const x = await council();
  const reply = await x.send("Revise");
  const start = Date.now();
  const claim = await claimThreadReply(f.db, new Date(start + 295_000));
  expect(claim?.packet?.reply).toBe("Revise");
  const finished = new Date(start + 301_000);
  await claim!.complete(0, finished);
  expect(await messageWakes(reply.id)).toEqual([]);
  expect(await x.prompts()).toEqual([reply.id]);
  expect(await claimThreadReply(f.db, new Date(start + 330_000))).toBeUndefined();
});

test("quoted references do not override an explicit reply or suppress a decision", async () => {
  const x = await council();
  const quote = `> @[agent:${x.agent.actorId}] old request`;
  const direct = await x.send(`${quote}\nRevise`, x.target.id);
  expect((await messageWakes(direct.id)).map((item) => item.agentActorEntityId)).toEqual([
    x.target.authorActorEntityId,
  ]);
  const explicit = await x.send(`@[agent:${x.agent.actorId}] Revise`, x.target.id);
  expect((await messageWakes(explicit.id)).map((item) => item.userAgentId)).toEqual([
    x.agent.agentId,
  ]);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  const ambiguous = await x.send(`${quote}\nRevise`);
  expect(await messageWakes(ambiguous.id)).toEqual([]);
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.agents).toHaveLength(2);
  expect(claim?.packet?.reply).toBe("Revise");
});

test("named members can be addressed before speaking without waking unrelated members", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Research team" });
  const editor = await ownedAgent(f, "alice", "Editor");
  for (const agent of [x.agent, editor]) await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(channel.id, "Hey Research, find the candidates");
  const first = await claimThreadReply(f.db);
  expect(first?.packet?.agents).toEqual(["Research"]);
  await first!.complete(0);
  expect(await ownerMessages(root.id)).toMatchObject([{ userAgentId: x.agent.agentId }]);
  await x.alice.sendMessage(channel.id, "Editorial note", root.id);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  await x.alice.sendMessage(channel.id, "Editor, please review", root.id);
  expect((await claimThreadReply(f.db))?.packet?.agents).toEqual(["Editor"]);
});

test("a burst of fragments makes one decision and retains each source with one charge", async () => {
  const x = await council();
  const first = await x.send("Research, find the tasks");
  const last = await x.send("Only overdue ones");
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.reply).toBe("Research, find the tasks\nOnly overdue ones");
  await claim!.complete(claim!.packet!.agents.indexOf("Research"), new Date(), {
    tokens: 10,
    elapsedMs: 30,
  });
  const items = [...(await ownerMessages(first.id)), ...(await ownerMessages(last.id))];
  expect(items.map((item) => item.userAgentId)).toEqual([x.agent.agentId, x.agent.agentId]);
  expect(
    items.filter(({ sourceRef }) => sourceRef.source === "owner_message" && sourceRef.overhead),
  ).toHaveLength(1);
  expect(await claimThreadReply(f.db)).toBeUndefined();
});

test("a fragment arriving during inference supersedes the lease but keeps the original request", async () => {
  const x = await council();
  const first = await x.send("Research, list the tasks");
  const old = await claimThreadReply(f.db);
  const next = await x.send("Group them by assignee");
  expect((await old!.complete(0)).result).toBe("stale");
  expect(await ownerMessages(first.id)).toEqual([]);
  const current = await claimThreadReply(f.db);
  expect(current?.sourceIds).toEqual([first.id, next.id]);
  await current!.complete(current!.packet!.agents.indexOf("Research"));
  expect(await ownerMessages(first.id)).toHaveLength(1);
  expect(await ownerMessages(next.id)).toHaveLength(1);
});

test("a large thread counts authors outside the bounded evidence window", async () => {
  const x = await council(9);
  const reply = await x.send("Revise");
  expect(await messageWakes(reply.id)).toEqual([]);
  const decision = await claimThreadReply(f.db);
  expect(decision?.packet?.agents).toHaveLength(9);
  expect(decision?.packet?.context).toHaveLength(8);
  await decision!.complete(8);
  expect(await messageWakes(reply.id)).toHaveLength(1);
});

test("blocked participants prompt before scheduling and when eligibility changes before claim", async () => {
  const x = await council();
  const pending = await x.send("Revise");
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet).toBeUndefined();
  await claim!.complete(null);
  expect(await x.prompts()).toEqual([pending.id]);
  const blocked = await x.send("Revise again");
  expect(await x.prompts()).toEqual([blocked.id]);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await messageWakes(blocked.id)).toEqual([]);
});

test("only resolved decisions steer a live turn and each charges the goal once within budget", async () => {
  const x = await hostFixture(f);
  const editor = await x.sibling("Editor");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Draft" });
  for (const agent of [x.agent, editor]) await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Draft`);
  for (const agent of [x.agent, editor])
    await createMessagingService(f.db, {
      ...x.agentIdentity,
      actorEntityId: agent.actorId,
    }).sendMessage(channel.id, "Ready", root.id);
  const [claimed] = await x.claim();
  const reply = await x.alice.sendMessage(channel.id, "Shorter", root.id);
  const decision = await claimThreadReply(f.db);
  expect(decision?.packet?.reply).toBe("Shorter");
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  expect(await messageWakes(reply.id)).toEqual([]);
  expect(await x.claim()).toEqual([]);
  await decision!.complete(null);
  const live = await x.alice.sendMessage(channel.id, "Shorter again", root.id);
  expect(await messageWakes(live.id)).toEqual([]);
  const next = await claimThreadReply(f.db);
  await next!.complete(next!.packet!.agents.indexOf("Editor"));
  expect((await messageWakes(live.id)).map((item) => item.userAgentId)).toEqual([editor.agentId]);
  const id = claimed!.turn.id;
  const steer = () =>
    x.run((tx) =>
      steerTurn(tx, x.identity, id, { attempt: 1, harnessCanSteer: true, awaitingRequestIds: [] }),
    );
  const followUp = await x.alice.sendMessage(channel.id, "Revise the title", root.id);
  const selection = await claimThreadReply(f.db);
  expect((await steer()).items).toEqual([]);
  await selection!.complete(selection!.packet!.agents.indexOf("Research"), new Date(), {
    tokens: 42,
    elapsedMs: 200,
  });
  const [item] = await messageWakes(followUp.id);
  expect((await steer()).items.map((entry) => entry.id)).toEqual([item!.id]);
  const budget = { goalStarts: 1, goalTokens: 42, goalElapsedMs: 200 };
  expect(await x.turnRow(id)).toMatchObject(budget);
  await x.run((tx) =>
    reportSteer(tx, x.identity, item!.id, { turnId: id, attempt: 1, result: "undelivered" }),
  );
  expect((await steer()).items.map((entry) => entry.id)).toEqual([item!.id]);
  expect(await x.turnRow(id)).toMatchObject(budget);
  await f.db
    .update(agentTurns)
    .set({ goalElapsedMs: defaultExecutionLimits.minutes * 60_000 - 1 })
    .where(eq(agentTurns.id, id));
  const last = await x.alice.sendMessage(channel.id, "And the subtitle", root.id);
  const blocked = await claimThreadReply(f.db);
  await blocked!.complete(blocked!.packet!.agents.indexOf("Research"), new Date(), {
    tokens: 42,
    elapsedMs: 200,
  });
  expect(await steer()).toEqual({ items: [], waiting: true });
  expect(await messageWakes(last.id)).toMatchObject([
    { status: "pending", turnId: null, sourceRef: { overhead: { tokens: 42, elapsedMs: 200 } } },
  ]);
  expect((await x.turnRow(id)).goalElapsedMs).toBe(defaultExecutionLimits.minutes * 60_000 - 1);
});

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
  expect(decision.analytics).toMatchObject({ userId: "alice", organizationId: f.orgA });
  await decision.complete(decision.packet!.agents.indexOf("Editor"), new Date(), {
    tokens: 42,
    elapsedMs: 200,
  });
  await decision.complete(0);
  expect(await messageWakes(reply.id)).toMatchObject([
    {
      userAgentId: second.agentId,
      sourceRef: { source: "owner_message", overhead: { tokens: 42, elapsedMs: 200 } },
    },
  ]);
  const moved = await x.alice.sendMessage(channel.id, "Edit the last line", root.id);
  const oldHome = await claimThreadReply(f.db);
  expect(oldHome?.packet?.reply).toBe("Edit the last line");
  expect(oldHome?.analytics.id).not.toBe(decision.analytics.id);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, second.agentId));
  await oldHome!.complete(oldHome!.packet!.agents.indexOf("Editor"));
  expect(await messageWakes(moved.id)).toEqual([]);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.conversationWork(channel.id)).needsMentionMessageIds).toEqual([moved.id]);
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
    ({ sourceRef }) =>
      ("messageId" in sourceRef && sourceRef.messageId === id) ||
      ("messageIds" in sourceRef && sourceRef.messageIds.includes(id)),
  );
const ownerMessages = async (id: string) =>
  (await messageWakes(id)).filter((item) => item.source === "owner_message");

test("without agent authors only explicit mentions are owner messages", async () => {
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
  expect(await ownerMessages(followUp.id)).toEqual([]);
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
  expect(await ownerMessages(agentReply.id)).toEqual([]);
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
  expect(await ownerMessages(shared.id)).toEqual([]);
});

test("another person's mention or follow-up is never an owner message, even in a joined thread", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Research`);
  expect(await messageWakes(root.id)).toHaveLength(1);
  const mention = await x.bob.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Hi`);
  const followUp = await x.bob.sendMessage(channel.id, "And investors?", root.id);
  expect(await messageWakes(mention.id)).toEqual([]);
  expect(await ownerMessages(followUp.id)).toEqual([]);
});
