import { sessionKeys, subscriptionLimits } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { commit } from "../../../core/effects";
import { workspaceContext } from "../../../core/session/workspace";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { createRepositories } from "../../../repositories";
import {
  agentTurns,
  agentWorkItems,
  messagingMessages,
  notifications,
  userAgents,
} from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { finishInput, hostFixture } from "../../../testing/agent-work/host";
import { executeUserAgentTool } from "../../../testing/agent-work/tool-execution";
import { insertTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { sendMessageAs } from "../../messaging/messages/messages";
import { finishHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
import { decideCollaboration } from "../owner/collaboration";
import { retryTurn } from "../owner/commands";
import { setWake } from "../queue/wakes";
import { queryNeedsYou, needsYouKeys } from "../status/needs-you";
import { ensureThreadFollow } from "../subscriptions/automatic";
import { admit } from "./admission";
import { chargeCollaborationStart } from "./collaboration-budget";
import { chargeTool } from "./goal-budget";
import { claimThreadReply } from "./messages/decision";
import { routeMessage } from "./messages/router";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const x = await hostFixture(f);
  const peer = await x.sibling("Editor");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Collaboration" });
  for (const agent of [x.agent, peer]) await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Review this`);
  const [claim] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  const send = async (
    actorId: string,
    turnId: string | undefined,
    body: string,
    threadId = root.id,
    owner = x.owner,
  ) =>
    x.run(async (tx) => {
      const identity = { ...owner, actorEntityId: actorId };
      const resolved = await workspaceContext(tx, identity);
      return sendMessageAs(
        resolved.context,
        identity,
        { actor: resolved.actor, authorName: resolved.actor.name },
        {
          conversationId: channel.id,
          threadId,
          body,
          originTurnId: turnId,
        },
      );
    });
  const finish = (turnId: string, identity = x.identity) =>
    x.run((tx) =>
      finishHeldTurn(tx, identity, turnId, {
        ...finishInput("replied"),
        usage: { totalTokens: 20 },
      }),
    );
  return { ...x, peer, channel, root, turnId: claim!.turn.id, send, finish };
}

test("a same-owner handoff and callback wake exactly their targets without another human mention", async () => {
  const x = await fixture();
  const message = await x.send(
    x.agent.actorId,
    x.turnId,
    `@[agent:${x.peer.actorId}] Review the change`,
  );
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, message.id));
  await x.run((tx) =>
    routeMessage(tx, { ...x.owner, actorEntityId: x.agent.actorId }, stored!, "channel", false),
  );
  const deliveries = (await x.items()).filter((item) => item.source === "agent_message");
  expect(deliveries).toHaveLength(1);
  expect(deliveries[0]).toMatchObject({
    agentActorEntityId: x.peer.actorId,
    collaborationRootTurnId: x.turnId,
  });
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, message.id)),
  ).toHaveLength(0);
  await x.finish(x.turnId);
  const [claim] = await x.claim();
  expect(claim?.turn.kind).toBe("interactive");
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  expect((await x.turnRow(x.turnId)).collaborationSteps).toBe(1);
  const peerTurn = await x.turnRow(claim!.turn.id);
  expect(peerTurn.goalTurnId).toBeNull();
  await x.run((tx) => chargeTool(tx, peerTurn.sessionId, false, x.turnId));
  expect((await x.turnRow(peerTurn.id)).goalToolCalls).toBe(1);
  expect((await x.turnRow(x.turnId)).goalToolCalls).toBe(1);
  await x.send(x.peer.actorId, claim!.turn.id, `@[agent:${x.agent.actorId}] Review complete`);
  await x.finish(claim!.turn.id);
  const [callback] = await x.claim();
  expect(callback?.turn.userAgentId).toBe(x.agent.agentId);
  expect(callback?.turn.kind).toBe("interactive");
  expect((await x.turnRow(callback!.turn.id)).collaborationRootTurnId).toBe(x.turnId);
});

async function exchange() {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review the draft`);
  await x.finish(x.turnId);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  const [claim] = await x.claim();
  const peerId = claim!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, peerId, { attempt: 1, droppedItemIds: [] }));
  return { ...x, peerId };
}

test("JEV routes a completed peer's question once and keeps both replies on the same budget", async () => {
  const x = await exchange();
  const question = await x.send(x.peer.actorId, x.peerId, "Should I include pricing?");
  await x.finish(x.peerId);
  const decision = await claimThreadReply(f.db);
  expect(decision?.candidateIds).toEqual([x.agent.actorId]);
  expect(decision?.packet?.context.at(-1)?.speaker).toBe(0);
  await decision!.complete(0);
  await decision!.complete(0);
  const [callback] = await x.claim();
  expect(callback!.items).toMatchObject([
    {
      source: "agent_message",
      sourceRef: {
        messageId: question.id,
        senderTurnId: x.peerId,
        reason: "inferred",
      },
    },
  ]);
  expect(callback!.turn.kind).toBe("interactive");
  await x.run((tx) =>
    startTurn(tx, x.identity, callback!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  await x.send(x.agent.actorId, callback!.turn.id, "Yes, include enterprise plans.");
  const answer = await claimThreadReply(f.db);
  expect(answer?.candidateIds).toEqual([x.peer.actorId]);
  await x.finish(callback!.turn.id);
  await answer!.complete(0, new Date(), undefined, true);
  expect((await x.claim())[0]?.turn.userAgentId).toBe(x.peer.agentId);
  expect(await x.turnRow(x.turnId)).toMatchObject({
    collaborationSteps: 2,
    collaborationDeliveries: 3,
  });
});

test("parallel peer results do not supersede each other while JEV is deciding", async () => {
  const x = await fixture();
  const third = await x.sibling("Designer");
  await x.alice.addAgent(x.channel.id, third.agentId);
  await x.send(
    x.agent.actorId,
    x.turnId,
    `@[agent:${x.peer.actorId}] @[agent:${third.actorId}] Review the draft`,
  );
  await x.finish(x.turnId);
  const claims = await x.claim();
  const decisions = [];
  for (const peer of [x.peer, third]) {
    const claim = claims.find((c) => c.turn.userAgentId === peer.agentId)!;
    await x.run((tx) =>
      startTurn(tx, x.identity, claim.turn.id, { attempt: 1, droppedItemIds: [] }),
    );
    await x.send(peer.actorId, claim.turn.id, "Here are my findings.");
    await x.finish(claim.turn.id);
    decisions.push((await claimThreadReply(f.db))!);
  }
  for (const decision of decisions.reverse())
    await decision.complete(decision.candidateIds.indexOf(x.agent.actorId));
  const callbacks = (await x.items()).filter(
    (item) => item.source === "agent_message" && item.userAgentId === x.agent.agentId,
  );
  expect(callbacks).toHaveLength(2);
  expect((await x.turnRow(x.turnId)).collaborationDeliveries).toBe(4);
});

test("Jev excludes the sender and rechecks membership across owners", async () => {
  const x = await exchange();
  const stranger = await ownedAgent(f, "bob", "Other owner");
  await x.bob.addAgent(x.channel.id, stranger.agentId);
  await x.send(x.peer.actorId, x.peerId, "Other owner, review this?");
  const decision = await claimThreadReply(f.db);
  expect(decision?.candidateIds.sort()).toEqual([x.agent.actorId, stranger.actorId].sort());
  await x.bob.removeAgent(x.channel.id, stranger.actorId);
  expect((await decision!.complete(decision!.packet!.agents.indexOf("Other owner"))).result).toBe(
    "quiet",
  );
  expect((await x.items()).filter((item) => item.source === "agent_message")).toHaveLength(1);
});

test("a peer acknowledgment is quiet when the decision model selects none, and the last callback waits for Continue", async () => {
  const x = await exchange();
  await x.send(x.peer.actorId, x.peerId, "Thanks!");
  const quiet = await claimThreadReply(f.db);
  await quiet!.complete("none");
  expect((await x.items()).filter((item) => item.source === "agent_message")).toHaveLength(1);
  expect((await x.items()).filter((item) => item.source === "subscription_event")).toEqual([]);
  expect((await x.turnRow(x.turnId)).collaborationDeliveries).toBe(1);
  await f.db.update(agentTurns).set({ collaborationSteps: 10 }).where(eq(agentTurns.id, x.turnId));
  await x.send(x.peer.actorId, x.peerId, "Here are my findings.");
  await x.finish(x.peerId);
  await (await claimThreadReply(f.db))!.complete(0);
  expect(await x.claim()).toHaveLength(0);
  expect((await queryNeedsYou(f.db, x.owner)).collaborations).toMatchObject([
    { id: x.turnId, pending: 1 },
  ]);
  await x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, "continue"));
  expect((await x.claim())[0]?.turn.userAgentId).toBe(x.agent.agentId);
});

test("turning off proactive assistance drops an inferred peer reply but permits an explicit one", async () => {
  const x = await exchange();
  await x.send(x.peer.actorId, x.peerId, "Should I include pricing?");
  await (await claimThreadReply(f.db))!.complete(0);
  const { agents } = await createRepositories(f.db).forOwnerSession(x.owner);
  await agents.saveTriggers({ agentId: x.agent.agentId, proactiveEnabled: false });
  await x.send(x.peer.actorId, x.peerId, "Should I check taxes too?");
  expect(await claimThreadReply(f.db)).toBeUndefined();
  await x.send(x.peer.actorId, x.peerId, `@[agent:${x.agent.actorId}] Please confirm.`);
  const replies = (await x.items()).filter(
    (item) => item.source === "agent_message" && item.userAgentId === x.agent.agentId,
  );
  expect(replies.map((item) => item.status).sort()).toEqual(["dropped", "pending"]);
});

test("an unavailable classifier cannot infer a peer handoff or ask a human to edit the agent's message", async () => {
  const x = await exchange();
  const reply = await x.send(x.peer.actorId, x.peerId, "Research, include taxes?");
  await (await claimThreadReply(f.db))!.complete(null);
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, reply.id));
  expect(stored?.needsMention).toBe(false);
  expect((await x.turnRow(x.turnId)).collaborationDeliveries).toBe(1);
  expect(await claimThreadReply(f.db)).toBeUndefined();
});

test("peer tools respect the root agent's current limit and roll back rejected charges", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await x.finish(x.turnId);
  const [claim] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  const peer = await x.turnRow(claim!.turn.id);
  const setTools = (tools: number | null) =>
    f.db
      .update(userAgents)
      .set({ executionLimits: { ...defaultExecutionLimits, tools } })
      .where(eq(userAgents.id, x.agent.agentId));
  const charge = () => x.run((tx) => chargeTool(tx, peer.sessionId, false, x.turnId));
  await setTools(1);
  await charge();
  expect(await rejection(charge())).toBeInstanceOf(ConflictError);
  expect((await x.turnRow(peer.id)).goalToolCalls).toBe(1);
  await setTools(null);
  await charge();
  expect((await x.turnRow(x.turnId)).goalToolCalls).toBe(2);
});

async function followedPeer() {
  const x = await fixture();
  const chief = await ownedAgent(f, "bob", "Chief");
  const device = { ...chief.identity, deviceId: chief.device.id };
  await x.bob.addAgent(x.channel.id, chief.agentId);
  const follow = await x.run((tx) =>
    ensureThreadFollow(
      tx,
      {
        organizationId: f.orgA,
        ownerUserId: "bob",
        userAgentId: chief.agentId,
        agentActorEntityId: chief.actorId,
      },
      x.channel.id,
      x.root.id,
    ),
  );
  const ask = async () => {
    const message = await x.send(
      x.agent.actorId,
      x.turnId,
      `@[agent:${chief.actorId}] Review these findings`,
    );
    expect(await x.claim({}, undefined, device)).toEqual([]);
    const decision = await claimThreadReply(f.db);
    expect(decision?.candidateIds).toEqual([chief.actorId]);
    expect(decision?.packet?.reply).toBe("@agent_0 Review these findings");
    await decision!.complete(0);
    return message;
  };
  return { ...x, chief, device, follow, ask };
}

test("Jev can invite another owner's agent without a mention, previous exchange or follow", async () => {
  const x = await fixture();
  const chief = await ownedAgent(f, "bob", "Security");
  await x.bob.addAgent(x.channel.id, chief.agentId);
  const message = await x.send(x.agent.actorId, x.turnId, "We need a security review.");
  const decision = await claimThreadReply(f.db);
  expect(decision?.candidateIds).toEqual([chief.actorId]);
  await decision!.complete(0);
  const [claim] = await x.claim({}, undefined, { ...chief.identity, deviceId: chief.device.id });
  expect(await x.itemRow(claim!.items[0]!.id)).toMatchObject({
    source: "subscription_event",
    ownerUserId: "bob",
    agentHops: 1,
    sourceRef: { messageIds: [message.id] },
  });
});

for (const state of ["stopped", "active"] as const) {
  test(`an unrelated ${state === "active" ? "exhausted" : "stopped"} chain does not block a cross-owner handoff`, async () => {
    const x = await fixture();
    const elsewhere = await x.alice.sendMessage(x.channel.id, "Unrelated collaboration");
    const unrelated = await insertTurn(f.db, x.peer, threadTurn(x.channel.id, elsewhere.id));
    await f.db
      .update(agentTurns)
      .set({ status: "completed", collaborationState: state, collaborationSteps: 10 })
      .where(eq(agentTurns.id, unrelated.id));
    await f.db
      .update(agentTurns)
      .set({ collaborationSteps: 1 })
      .where(eq(agentTurns.id, x.turnId));
    const chief = await ownedAgent(f, "bob", "Security");
    await x.bob.addAgent(x.channel.id, chief.agentId);
    const message = await x.send(x.agent.actorId, x.turnId, "We need a security review.");
    const decision = await claimThreadReply(f.db);
    expect(decision?.candidateIds).toEqual([chief.actorId]);
    await decision!.complete(0);
    const [claim] = await x.claim({}, undefined, { ...chief.identity, deviceId: chief.device.id });
    expect(claim?.items).toMatchObject([
      { source: "subscription_event", sourceRef: { messageIds: [message.id] } },
    ]);
  });
}

test("a peer can clarify a received request without a new mention", async () => {
  const x = await followedPeer();
  await x.ask();
  await x.finish(x.turnId);
  const [claim] = await x.claim({}, undefined, x.device);
  const id = claim!.turn.id;
  await x.run((tx) => startTurn(tx, x.device, id, { attempt: 1, droppedItemIds: [] }));
  const reply = await x.send(x.chief.actorId, id, "Which environment?", x.root.id, x.device);
  const decision = await claimThreadReply(f.db);
  expect(decision?.candidateIds).toContain(x.agent.actorId);
  await decision!.complete(
    decision!.candidateIds.indexOf(x.agent.actorId),
    new Date(),
    undefined,
    true,
  );
  const [callback] = await x.claim();
  expect(await x.itemRow(callback!.items[0]!.id)).toMatchObject({
    agentHops: 2,
    ownerUserId: "alice",
    source: "subscription_event",
    sourceRef: { messageIds: [reply.id] },
  });
});

test("Jev can select a new request across owners", async () => {
  const x = await followedPeer();
  await x.ask();
  await x.finish(x.turnId);
  const [claim] = await x.claim({}, undefined, x.device);
  const id = claim!.turn.id;
  await x.run((tx) => startTurn(tx, x.device, id, { attempt: 1, droppedItemIds: [] }));
  await x.send(x.chief.actorId, id, "Start a different project.", x.root.id, x.device);
  const decision = await claimThreadReply(f.db);
  expect((await decision!.complete(decision!.candidateIds.indexOf(x.agent.actorId))).result).toBe(
    "admitted",
  );
  expect(await x.claim()).toHaveLength(1);
});

test("a cross-owner mention and callback use each recipient's own thread follow and budget", async () => {
  const x = await followedPeer();
  const message = await x.ask();
  await x.finish(x.turnId);
  const [claim] = await x.claim({}, undefined, x.device);
  expect(claim?.items).toMatchObject([
    {
      source: "subscription_event",
      sourceRef: { subscriptionId: x.follow!.id, messageIds: [message.id] },
    },
  ]);
  const id = claim!.turn.id;
  expect(await x.turnRow(id)).toMatchObject({
    ownerUserId: "bob",
    goalTurnId: null,
    collaborationRootTurnId: id,
    kind: "unattended",
  });
  await x.run((tx) => startTurn(tx, x.device, id, { attempt: 1, droppedItemIds: [] }));
  const { result } = await executeUserAgentTool(
    f.db,
    { ...x.device, userAgentId: x.chief.agentId },
    "reply",
    { requestId: crypto.randomUUID(), body: `@[agent:${x.agent.actorId}] Here are my findings` },
    { turnId: id, attempt: 1 },
  );
  expect(result).toHaveProperty("output");
  await x.finish(id, x.device);
  await (await claimThreadReply(f.db))!.complete(0);
  const [answer] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.originTurnId, id));
  const [callback] = await x.claim();
  expect(callback?.items).toMatchObject([
    {
      source: "subscription_event",
      sourceRef: { messageIds: [answer!.id] },
    },
  ]);
  expect(await x.itemRow(callback!.items[0]!.id)).toMatchObject({
    agentHops: 2,
    ownerUserId: "alice",
  });
});

test("an explicit callback cannot exceed the peer hop limit", async () => {
  const x = await followedPeer();
  await x.ask();
  await x.finish(x.turnId);
  const [claim] = await x.claim({}, undefined, x.device);
  const id = claim!.turn.id;
  await x.run((tx) => startTurn(tx, x.device, id, { attempt: 1, droppedItemIds: [] }));
  await f.db
    .update(agentWorkItems)
    .set({ agentHops: subscriptionLimits.agentHops })
    .where(eq(agentWorkItems.turnId, id));
  await x.send(x.chief.actorId, id, `@[agent:${x.agent.actorId}] Again`, x.root.id, x.device);
  await (await claimThreadReply(f.db))!.complete(0);
  expect(await x.claim()).toEqual([]);
  // Passing the request to another agent of Bob's must not reset the chain.
  const editor = await ownedAgent(f, "bob", "Second reviewer");
  await x.bob.addAgent(x.channel.id, editor.agentId);
  await x.send(x.chief.actorId, id, `@[agent:${editor.actorId}] Check this`, x.root.id, x.device);
  const device = { ...editor.identity, deviceId: editor.device.id };
  const [peer] = await x.claim({}, undefined, device);
  await x.run((tx) => startTurn(tx, device, peer!.turn.id, { attempt: 1, droppedItemIds: [] }));
  await x.send(
    editor.actorId,
    peer!.turn.id,
    `@[agent:${x.agent.actorId}] Again`,
    x.root.id,
    device,
  );
  await (await claimThreadReply(f.db))!.complete(0);
  expect(await x.claim()).toEqual([]);
});

test("a queued peer follow cannot start after proactive assistance is revoked", async () => {
  const x = await followedPeer();
  await x.ask();
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.chief.agentId));
  expect(await x.claim({}, undefined, x.device)).toEqual([]);
});

test("a peer follow cannot bypass a negative decision or disabled proactive assistance", async () => {
  const x = await followedPeer();
  await x.send(x.agent.actorId, undefined, `@[agent:${x.chief.actorId}] Missing turn`);
  await x.send(x.agent.actorId, x.turnId, `> @[agent:${x.chief.actorId}] Quoted`);
  await x.send(x.agent.actorId, x.turnId, "Chief, review this");
  await (await claimThreadReply(f.db))!.complete("none");
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.chief.agentId));
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.chief.actorId}] Review`);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  const observed = await f.db
    .select()
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.userAgentId, x.chief.agentId),
        eq(agentWorkItems.source, "subscription_event"),
      ),
    );
  expect(observed).toEqual([]);
  expect(await x.claim({}, undefined, x.device)).toEqual([]);
});

test("missing provenance, foreign owners and quoted mentions cannot delegate work", async () => {
  const x = await fixture();
  const stranger = await ownedAgent(f, "bob", "Other owner");
  await x.bob.addAgent(x.channel.id, stranger.agentId);
  await x.send(x.agent.actorId, undefined, `@[agent:${x.peer.actorId}] No live turn`);
  await x.send(x.agent.actorId, x.turnId, `> @[agent:${x.peer.actorId}] Quoted\nNo request`);
  await x.send(x.agent.actorId, x.turnId, `@[agent:${stranger.actorId}] Foreign owner`);
  expect((await x.items()).filter((item) => item.source === "agent_message")).toHaveLength(0);
});

test("concurrent branches share ten starts, retain waiting work and expose one owner checkpoint", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await x.finish(x.turnId);
  await f.db.update(agentTurns).set({ collaborationSteps: 9 }).where(eq(agentTurns.id, x.turnId));
  const otherThread = await x.alice.sendMessage(x.channel.id, "Separate thread");
  const first = await insertTurn(f.db, x.agent, threadTurn(x.channel.id, otherThread.id));
  const other = await insertTurn(f.db, x.peer, threadTurn(x.channel.id, otherThread.id));
  for (const turn of [first, other])
    await f.db
      .update(agentTurns)
      .set({ status: "assigned", collaborationRootTurnId: x.turnId })
      .where(eq(agentTurns.id, turn.id));
  const results = await Promise.all(
    [first.id, other.id].map(async (id) =>
      x.run(async (tx) => chargeCollaborationStart(tx, await x.turnRow(id))),
    ),
  );
  expect(results.filter(Boolean)).toHaveLength(1);
  expect((await x.turnRow(x.turnId)).collaborationSteps).toBe(10);
  const needs = await queryNeedsYou(f.db, x.owner);
  expect(needs.collaborations).toMatchObject([{ id: x.turnId, steps: 10 }]);
  const keys = await f.db.execute(
    sql`select key from (${needsYouKeys("alice", [f.orgA])}) attention`,
  );
  expect(keys.filter((row) => row.key === `collaboration:${x.turnId}`)).toHaveLength(1);
  expect(
    await rejection(
      x.run((tx) =>
        decideCollaboration(
          tx,
          { ...x.owner, actorEntityId: x.peer.actorId },
          x.turnId,
          0,
          "continue",
        ),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, "continue"));
  expect(await x.turnRow(x.turnId)).toMatchObject({
    collaborationSteps: 10,
    collaborationLimit: 20,
    collaborationRevision: 1,
  });
  expect(
    await rejection(x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, "continue"))),
  ).toBeInstanceOf(ConflictError);
});

for (const source of ["answer", "approval_result"] as const) {
  test(`${source} survives a full delivery allowance and waits for Continue at the step limit`, async () => {
    const x = await fixture();
    const turn = await x.turnRow(x.turnId);
    await x.finish(x.turnId);
    await f.db
      .update(agentTurns)
      .set({
        collaborationState: "active",
        collaborationSteps: 10,
        collaborationDeliveries: 32,
      })
      .where(eq(agentTurns.id, x.turnId));
    const { items } = await x.run((tx) =>
      admit(tx, [
        {
          type: "request",
          source,
          request: {
            ...turn,
            id: crypto.randomUUID(),
            turnId: x.turnId,
            sessionKey: sessionKeys.thread(x.root.id),
            conversationId: x.channel.id,
            anchorMessageId: x.root.id,
          },
        },
      ]),
    );
    expect(items).toMatchObject([{ source, collaborationRootTurnId: x.turnId }]);
    expect(await x.claim()).toHaveLength(0);
    await x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, "continue"));
    expect((await x.claim())[0]?.turn.userAgentId).toBe(x.agent.agentId);
  });
}

for (const action of ["continue", "stop"] as const) {
  test(`${action} resolves a failed last step with no queued callback`, async () => {
    const x = await fixture();
    await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
    await x.finish(x.turnId);
    await f.db.update(agentTurns).set({ collaborationSteps: 9 }).where(eq(agentTurns.id, x.turnId));
    const [claim] = await x.claim();
    const id = claim!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
    await x.run((tx) =>
      finishHeldTurn(tx, x.identity, id, {
        ...finishInput(),
        status: "needs_attention",
        attentionReason: "failed",
        error: "Interrupted",
      }),
    );
    expect(await rejection(x.run((tx) => retryTurn(tx, x.owner, id)))).toBeInstanceOf(
      ConflictError,
    );
    expect((await queryNeedsYou(f.db, x.owner)).collaborations).toMatchObject([
      { id: x.turnId, pending: 0 },
    ]);
    await x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, action));
    if (action === "stop") {
      expect((await queryNeedsYou(f.db, x.owner)).turns).toHaveLength(0);
      expect((await x.items()).filter((item) => item.status === "submitted")).toHaveLength(0);
      return;
    }
    await x.run((tx) => retryTurn(tx, x.owner, id));
    expect(await x.turnRow(id)).toMatchObject({ status: "assigned", attempt: 2 });
  });
}

test("only one concurrent owner decision applies to a checkpoint revision", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await f.db.update(agentTurns).set({ collaborationSteps: 10 }).where(eq(agentTurns.id, x.turnId));
  const results = await Promise.allSettled(
    (["continue", "stop"] as const).map((action) =>
      x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, action)),
    ),
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
    ConflictError,
  );
  expect((await x.turnRow(x.turnId)).collaborationRevision).toBe(1);
});

test("a new owner request is independent while the previous collaboration stops", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await f.db.update(agentTurns).set({ collaborationSteps: 10 }).where(eq(agentTurns.id, x.turnId));
  await x.run((tx) => decideCollaboration(tx, x.owner, x.turnId, 0, "stop"));
  const fresh = await x.alice.sendMessage(
    x.channel.id,
    `@[agent:${x.agent.actorId}] New task`,
    x.root.id,
  );
  expect(
    (await x.items()).find(
      ({ sourceRef: ref }) => ref.source === "owner_message" && ref.messageId === fresh.id,
    ),
  ).toMatchObject({ collaborationRootTurnId: null, status: "pending" });
});

test("stop cancels the whole chain without deleting posted messages", async () => {
  const x = await fixture();
  const message = await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  const pending = (await x.items()).filter(
    (item) => item.collaborationRootTurnId === x.turnId && item.status === "pending",
  );
  expect(pending).toHaveLength(1);
  await f.db.update(agentTurns).set({ collaborationSteps: 10 }).where(eq(agentTurns.id, x.turnId));
  const recorded = recordQueries();
  await commit(recorded.db, (tx) => decideCollaboration(tx, x.owner, x.turnId, 0, "stop"));
  expect(await x.turnRow(x.turnId)).toMatchObject({
    collaborationState: "stopped",
    status: "stopping",
    interruption: "stop",
  });
  expect((await x.itemRow(pending[0]!.id)).status).toBe("dropped");
  expect(recorded.queries.some((query) => selectsFrom(query, "agent_work_items"))).toBe(false);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.id, message.id)),
  ).toHaveLength(1);
});

test("a fresh-message ping-pong stops at ten automatic runs even as the rate bucket refills", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await x.finish(x.turnId);
  let recipient = x.peer;
  const now = Date.now();
  for (let step = 1; step <= 10; step++) {
    const at = new Date(now + step * 15_000);
    const [claim] = await x.claim({}, at);
    expect(claim?.turn.userAgentId).toBe(recipient.agentId);
    await x.run((tx) =>
      startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }, at),
    );
    const next = recipient.actorId === x.peer.actorId ? x.agent : x.peer;
    await x.send(recipient.actorId, claim!.turn.id, `@[agent:${next.actorId}] Result ${step}`);
    await x.finish(claim!.turn.id);
    recipient = next;
  }
  expect(await x.claim({}, new Date(now + 200_000))).toHaveLength(0);
  expect(await x.turnRow(x.turnId)).toMatchObject({ collaborationSteps: 10 });
  const checkpoint = (await queryNeedsYou(f.db, x.owner)).collaborations;
  expect(checkpoint).toMatchObject([{ id: x.turnId, pending: 1 }]);
});

test("removing a recipient from the conversation holds an already queued delegation", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await x.finish(x.turnId);
  await x.alice.removeAgent(x.channel.id, x.peer.actorId);
  expect(await x.claim()).toHaveLength(0);
  expect((await x.items()).find((item) => item.source === "agent_message")?.status).toBe("pending");
});

test("deleting the original request holds a handoff in another thread", async () => {
  const x = await fixture();
  const elsewhere = await x.alice.sendMessage(x.channel.id, "Related work");
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review here`, elsewhere.id);
  await x.finish(x.turnId);
  await x.alice.deleteMessage(x.root.id);
  expect(await x.claim()).toHaveLength(0);
  expect((await x.items()).find((item) => item.source === "agent_message")?.status).toBe("pending");
});

test("quoted targets do not consume fan-out allowance and fresh requests stop at the queue budget", async () => {
  const x = await fixture();
  await x.send(x.agent.actorId, x.turnId, `\`@[agent:${x.peer.actorId}]\` is an example`);
  expect((await x.turnRow(x.turnId)).collaborationDeliveries).toBe(0);
  for (let index = 0; index < 34; index++)
    await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review ${index}`);
  expect((await x.items()).filter((item) => item.source === "agent_message")).toHaveLength(32);
  expect((await x.turnRow(x.turnId)).collaborationDeliveries).toBe(32);
  expect((await queryNeedsYou(f.db, x.owner)).collaborations).toMatchObject([
    { id: x.turnId, pending: 32 },
  ]);
});

test("cross-thread handoffs and self-wakes retain the same collaboration root", async () => {
  const x = await fixture();
  const elsewhere = await x.alice.sendMessage(x.channel.id, "Related work");
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review here`, elsewhere.id);
  const [delegated] = (await x.items()).filter((item) => item.source === "agent_message");
  expect(delegated?.collaborationRootTurnId).toBe(x.turnId);
  await x.finish(x.turnId);
  const [claim] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  const session = await x.session(
    {
      key: sessionKeys.thread(elsewhere.id),
      kind: "thread",
      origin: { conversationId: x.channel.id, threadId: elsewhere.id },
    },
    x.peer,
  );
  await x.run((tx) =>
    setWake(tx, session, claim!.turn.id, {
      requestId: crypto.randomUUID(),
      note: "Check the review",
      at: new Date(Date.now() + 120_000),
    }),
  );
  expect(
    (await x.items()).find((item) => item.source === "self_wake")?.collaborationRootTurnId,
  ).toBe(x.turnId);
});

test("a timer queued before the first handoff cannot escape the collaboration checkpoint", async () => {
  const x = await fixture();
  const session = await x.session({
    key: sessionKeys.thread(x.root.id),
    kind: "thread",
    origin: { conversationId: x.channel.id, threadId: x.root.id },
  });
  const at = new Date(Date.now() + 120_000);
  await x.run((tx) =>
    setWake(tx, session, x.turnId, {
      requestId: crypto.randomUUID(),
      note: "Check the original work",
      at,
    }),
  );
  expect(
    (await x.items()).find((item) => item.source === "self_wake")?.collaborationRootTurnId,
  ).toBe(x.turnId);
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Review`);
  await x.finish(x.turnId);
  await f.db.update(agentTurns).set({ collaborationSteps: 10 }).where(eq(agentTurns.id, x.turnId));
  expect(await x.claim({}, new Date(at.getTime() + 1_000))).toHaveLength(0);
  expect(
    (await x.items())
      .filter((item) => item.status === "pending")
      .map((item) => item.source)
      .sort(),
  ).toEqual(["agent_message", "self_wake"]);
});

test("parallel starts at the last step defer the loser without failing it or spending twice", async () => {
  const x = await fixture();
  const elsewhere = await x.alice.sendMessage(x.channel.id, "Another branch");
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] First branch`);
  await x.send(x.agent.actorId, x.turnId, `@[agent:${x.peer.actorId}] Second branch`, elsewhere.id);
  await x.finish(x.turnId);
  await f.db.update(agentTurns).set({ collaborationSteps: 9 }).where(eq(agentTurns.id, x.turnId));
  const claimed = await x.claim();
  expect(claimed).toHaveLength(2);
  const starts = await Promise.all(
    claimed.map((claim) =>
      x.run((tx) => startTurn(tx, x.identity, claim.turn.id, { attempt: 1, droppedItemIds: [] })),
    ),
  );
  expect(starts.map((start) => start.status).sort()).toEqual(["cancelled", "running"]);
  expect(await x.turnRow(x.turnId)).toMatchObject({ collaborationSteps: 10, goalStarts: 1 });
  expect(
    (await x.items()).filter(
      (item) => item.source === "agent_message" && item.status === "pending",
    ),
  ).toHaveLength(1);
});
