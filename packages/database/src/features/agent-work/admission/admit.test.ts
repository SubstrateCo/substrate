import { sessionKeys } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { registerDevice } from "../../../core/devices/repository";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { agentTurns, agentWorkItems, messagingMessages, userAgents } from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { agentWorkAlerts } from "../../attention/agent-alerts";
import { accountAttentionKeys } from "../../attention/summary";
import { createMessagingService } from "../../messaging/service";
import { claimThreadReply } from "./messages/decision";
import { routeMessage } from "./messages/router";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("an owner message starts a turn on the first claim after it is sent", async () => {
  const x = await hostFixture(f);
  const message = await x.alice.sendMessage(x.dm.id, "One");
  const [claimed] = await x.claim({}, new Date());
  expect(claimed!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ source: "owner_message", messageId: message.id }),
  ]);
});

async function liveThreadTurn() {
  const x = await hostFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "planning",
    emails: ["bob@example.com"],
  });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Plan it`);
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const passive = async () => (await x.items()).filter((item) => item.source === "thread_context");
  return { ...x, channel, root, claimed: claimed!, host, passive };
}

test("only the owner can release a held follow; a new request has its own budget", async () => {
  const x = await liveThreadTurn();
  await createMessagingService(f.db, x.agentIdentity).sendMessage(
    x.channel.id,
    "First draft",
    x.root.id,
  );
  await x.host.finish(x.claimed.turn.id, {
    attempt: 1,
    status: "completed",
    outcome: "replied",
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  const setStarts = (starts: number | null) =>
    f.db
      .update(userAgents)
      .set({ executionLimits: { ...defaultExecutionLimits, starts } })
      .where(eq(userAgents.id, x.agent.agentId));
  await setStarts(1);
  const owner = await ownerAgentWork(f.db, x.owner);
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  const message = await x.bob.sendMessage(x.channel.id, "Continue the draft", x.root.id);
  const decision = await claimThreadReply(f.db);
  await decision!.complete(0, new Date(), undefined, true);
  const [held] = (await x.items()).filter((item) => item.source === "subscription_event");
  const warning = { name: "Research", anchorMessageId: message.id };
  expect((await bob.conversationWork(x.channel.id)).executionLimits).toEqual([warning]);
  expect((await owner.conversationWork(x.channel.id)).executionLimits).toEqual([
    { ...warning, owner: { itemId: held!.id, reason: "starts", limit: 1 } },
  ]);
  expect((await owner.listNeedsYou()).limits).toMatchObject([
    { id: held!.id, warning: { owner: { itemId: held!.id, reason: "starts", limit: 1 } } },
  ]);
  expect((await bob.listNeedsYou()).limits).toEqual([]);
  expect(await accountAttentionKeys(f.db, "alice")).toContainEqual({
    organizationId: f.orgA,
    key: `limit:${held!.id}`,
  });
  expect((await agentWorkAlerts(f.db, "alice")).map((alert) => alert.key)).toContain(
    `limit:${held!.id}`,
  );
  expect(await rejection(bob.continueItem(held!.id))).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(agentTurns)
    .set({ collaborationState: "active", collaborationSteps: 10 })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  expect((await owner.conversationWork(x.channel.id)).executionLimits).toBeUndefined();
  expect(await rejection(owner.continueItem(held!.id))).toBeInstanceOf(ConflictError);
  await owner.decideCollaboration(x.claimed.turn.id, 0, "continue");
  const later = new Date(Date.now() + 120_000);
  expect(await x.claim({}, later)).toEqual([]);
  await setStarts(null);
  expect((await owner.conversationWork(x.channel.id)).executionLimits).toBeUndefined();
  await setStarts(1);
  const next = await x.bob.sendMessage(x.channel.id, "Send a screenshot", x.root.id);
  await (await claimThreadReply(f.db))!.complete(0);
  const [fresh] = await x.claim({}, later);
  expect(fresh!.items.map((item) => item.sourceRef)).toMatchObject([{ messageIds: [next.id] }]);
  await owner.continueItem(held!.id);
  expect((await owner.listNeedsYou()).limits).toEqual([]);
  expect((await accountAttentionKeys(f.db, "alice")).map((row) => row.key)).not.toContain(
    `limit:${held!.id}`,
  );
  expect((await x.itemRow(held!.id)).goalTurnId).toBeNull();
  expect((await bob.conversationWork(x.channel.id)).executionLimits).toBeUndefined();
  expect(await rejection(owner.continueItem(held!.id))).toBeInstanceOf(ConflictError);
  expect((await x.turnRow(x.claimed.turn.id)).goalStarts).toBe(1);
});

test("other people's and other agents' thread messages join the live thread turn as passive context", async () => {
  const x = await liveThreadTurn();
  expect(x.claimed.session.key).toBe(sessionKeys.thread(x.root.id));
  const first = await x.bob.sendMessage(x.channel.id, "I have numbers", x.root.id);
  const second = await x.bob.sendMessage(x.channel.id, "And a chart", x.root.id);
  const context = await claimThreadReply(f.db);
  expect(context?.sourceIds).toEqual([first.id, second.id]);
  await context!.complete("none");
  const [batch, ...rest] = await x.passive();
  expect(rest).toEqual([]);
  expect(batch).toMatchObject({
    turnId: x.claimed.turn.id,
    lane: "background",
    sourceRef: {
      source: "thread_context",
      messageIds: [first.id, second.id],
      targetTurnId: x.claimed.turn.id,
      conversationId: x.channel.id,
      threadId: x.root.id,
    },
  });
  const owner = await ownerAgentWork(f.db, x.owner);
  const activity = await owner.agentActivity(x.agent.agentId);
  expect(activity.currentTurns.map((turn) => turn.id)).toContain(x.claimed.turn.id);
  expect(activity.queue.flatMap((entry) => entry.items.map((item) => item.id))).not.toContain(
    batch!.id,
  );
  await createMessagingService(f.db, x.agentIdentity).sendMessage(x.channel.id, "Mine", x.root.id);
  expect((await x.passive())[0]!.sourceRef).toMatchObject({ messageIds: [first.id, second.id] });
  await x.host.finish(x.claimed.turn.id, {
    attempt: 1,
    status: "completed",
    outcome: "replied",
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  expect(await x.itemRow(batch!.id)).toMatchObject({ status: "dropped", reason: "turn_finished" });
  const session = await x.session({ key: x.claimed.session.key, kind: "thread" });
  await x.item(session, { ...batch!.sourceRef }, { availableAt: new Date(0) });
  expect(await x.claim()).toEqual([]);
  const after = await x.bob.sendMessage(x.channel.id, "After the turn", x.root.id);
  const decision = await claimThreadReply(f.db);
  expect(decision?.messageId).toBe(after.id);
  await decision!.complete("none");
  expect((await x.items()).filter((item) => item.source === "subscription_event")).toEqual([]);
  const directed = await x.bob.sendMessage(x.channel.id, "Research, follow up", x.root.id);
  const selected = await claimThreadReply(f.db);
  await selected!.complete(0);
  expect((await x.items()).filter((item) => item.source === "subscription_event")).toEqual([
    expect.objectContaining({ sourceRef: expect.objectContaining({ messageIds: [directed.id] }) }),
  ]);
  const [followUp] = await x.claim({}, new Date(Date.now() + 70_000));
  expect(followUp!.session.destination).toEqual({
    conversationId: x.channel.id,
    threadId: x.root.id,
  });
});

test("concurrent replies to a live turn retain every message exactly once", async () => {
  const x = await liveThreadTurn();
  const first = await x.bob.sendMessage(x.channel.id, "First", x.root.id);
  const replies = await Promise.all(
    ["Two", "Three", "Four"].map((body) => x.bob.sendMessage(x.channel.id, body, x.root.id)),
  );
  const decisions = [];
  for (let i = 0; i <= replies.length; i++) decisions.push((await claimThreadReply(f.db))!);
  await Promise.all(decisions.map((decision) => decision.complete("none")));
  const ids = (await x.passive()).flatMap(({ sourceRef }) =>
    sourceRef.source === "thread_context" ? sourceRef.messageIds : [],
  );
  expect(ids.sort()).toEqual([first, ...replies].map((message) => message.id).sort());
});

test("replaying a merged reply after debounce adds no passive context or follow-up", async () => {
  const x = await liveThreadTurn();
  await x.bob.sendMessage(x.channel.id, "First", x.root.id);
  const reply = await x.bob.sendMessage(x.channel.id, "Second", x.root.id);
  await (await claimThreadReply(f.db))!.complete("none");
  await (await claimThreadReply(f.db))!.complete("none");
  const [batch] = await x.passive();
  expect(batch!.sourceRef).toMatchObject({ messageIds: expect.arrayContaining([reply.id]) });
  await f.db
    .update(agentWorkItems)
    .set({ availableAt: new Date(0) })
    .where(eq(agentWorkItems.id, batch!.id));
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, reply.id));
  const hints = await f.db.transaction((db) =>
    routeMessage(db, { userId: "bob", organizationId: f.orgA }, stored!, "channel", true),
  );
  expect(hints).toEqual([]);
  await (await claimThreadReply(f.db))!.complete("none");
  expect(await x.passive()).toHaveLength(1);
  expect((await x.items()).filter((item) => item.source === "subscription_event")).toEqual([]);
});

test("an owner's ordinary reply joins active work and starts a followed-thread turn after it ends", async () => {
  const x = await liveThreadTurn();
  const reply = await x.alice.sendMessage(x.channel.id, "Thanks, Bob", x.root.id);
  const passive = await x.passive();
  expect(passive).toHaveLength(1);
  expect(passive[0]!.sourceRef).toMatchObject({
    source: "thread_context",
    messageIds: [reply.id],
    targetTurnId: x.claimed.turn.id,
  });
  expect((await x.items()).filter((item) => item.source === "owner_message")).toHaveLength(1);
  await x.host.finish(x.claimed.turn.id, {
    attempt: 1,
    status: "completed",
    outcome: "replied",
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  const later = await x.alice.sendMessage(x.channel.id, "One more thing for Bob", x.root.id);
  expect((await x.items()).filter((item) => item.source === "subscription_event")).toEqual([
    expect.objectContaining({ sourceRef: expect.objectContaining({ messageIds: [later.id] }) }),
  ]);
  expect(await x.claim()).toEqual([]);
  const [followUp] = await x.claim({}, new Date(Date.now() + 70_000));
  expect(followUp!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ source: "subscription_event", messageIds: [later.id] }),
  ]);
});

test("an epoch handoff is admitted only from the agent's home device, once per epoch", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Hello");
  const session = await x.session({ key: sessionKeys.dm(x.dm.id), kind: "dm" });
  const input = { sessionId: session.id, fromEpoch: 0, body: "Hand off your notes." };
  const installationId = crypto.randomUUID();
  await registerDevice(f.db, "alice", { installationId, name: "Other", platform: "linux" });
  const other = await hostWork(f.db, { ...x.agent.identity, installationId });
  expect((await other.submitEpoch(input)).result).toEqual({ created: false });
  const home = await hostWork(f.db, x.agent.identity);
  expect((await home.submitEpoch(input)).result).toEqual({ created: true });
  expect((await home.submitEpoch(input)).result).toEqual({ created: false });
  const epochs = (await x.items()).filter((item) => item.source === "epoch");
  expect(epochs.map((item) => [item.lane, item.body])).toEqual([["system", input.body]]);
});
