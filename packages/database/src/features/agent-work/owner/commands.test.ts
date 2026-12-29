import type { TurnAttentionReason } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import {
  agentSessions,
  agentTurns,
  agentWorkItems,
  desktopDevices,
  userAgents,
} from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { finishInput, hostFixture } from "../../../testing/agent-work/host";
import { insertTurn, routineTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { steerTurn } from "../host/steering/steer";
import { dismissTurn, sendNow } from "./commands";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function running() {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const owner = await ownerAgentWork(f.db, x.owner);
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  const turnId = claimed!.turn.id;
  const attention = (reason: TurnAttentionReason = "unfinished_tool") =>
    f.db
      .update(agentTurns)
      .set({
        status: "needs_attention",
        attentionReason: reason,
        leaseDeviceId: null,
        leaseExpiresAt: null,
        finishedAt: new Date(),
      })
      .where(eq(agentTurns.id, turnId));
  const uncertain = async () => {
    await x.alice.sendMessage(x.dm.id, "Also this", root.id);
    const steered = await x.run((tx) =>
      steerTurn(
        tx,
        x.identity,
        turnId,
        { attempt: 1, harnessCanSteer: true, awaitingRequestIds: [] },
        new Date(Date.now() + 5_000),
      ),
    );
    const item = steered.items[0]!;
    const finished = await host.finish(turnId, finishInput("replied"));
    expect(finished.result.status).toBe("needs_attention");
    return item.id;
  };
  return { ...x, claimed: claimed!, host, owner, bob, turnId, attention, uncertain };
}

test("the owner stops a live turn; another person cannot, and an ended turn is a conflict", async () => {
  const x = await running();
  expect(await rejection(x.bob.stopTurn(x.turnId))).toBeInstanceOf(AccessDeniedError);
  const stopped = await x.owner.stopTurn(x.turnId);
  expect(stopped.result.turn).toMatchObject({ status: "stopping", interruption: "stop" });
  expect(stopped.hints).toContainEqual({
    audience: realtimeKeys.user("alice"),
    domain: "agent-work",
    workOrganizationId: f.orgA,
  });
  expect((await x.host.progress(x.turnId, { attempt: 1, consumedItemIds: [] })).result.status).toBe(
    "stopping",
  );
  await f.db
    .update(agentTurns)
    .set({ status: "cancelled", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, x.turnId));
  expect(await rejection(x.owner.stopTurn(x.turnId))).toBeInstanceOf(ConflictError);
});

test("retry runs the turn again as its next attempt, leased to the home desktop", async () => {
  const x = await running();
  expect(await rejection(x.owner.retryTurn(x.turnId))).toBeInstanceOf(ConflictError);
  await x.attention();
  const { result } = await x.owner.retryTurn(x.turnId);
  expect(result.turn).toMatchObject({
    status: "assigned",
    attempt: 2,
    generation: 2,
    attentionReason: null,
  });
  expect(await x.turnRow(x.turnId)).toMatchObject({ leaseDeviceId: x.agent.device.id });
  const synced = await x.host.sync();
  expect(synced.map((turn) => [turn.turn.id, turn.turn.attempt])).toEqual([[x.turnId, 2]]);
});

test("retry waits while another turn holds the same session", async () => {
  const x = await running();
  await x.attention();
  const other = await insertTurn(f.db, x.agent, {
    key: x.claimed.session.key,
    kind: "interactive",
    origin: x.claimed.session.origin,
  });
  await f.db
    .update(agentTurns)
    .set({ folderKey: x.claimed.turn.folderKey })
    .where(eq(agentTurns.id, other.id));
  expect(await rejection(x.owner.retryTurn(x.turnId))).toBeInstanceOf(ConflictError);
  expect(await rejection(x.owner.startFresh(x.turnId))).toBeInstanceOf(ConflictError);
  expect((await x.turnRow(x.turnId)).status).toBe("needs_attention");
});

test("one task at a time waits for existing work from another agent before retry or start fresh", async () => {
  const x = await running();
  await x.attention();
  await insertTurn(f.db, await x.sibling("Reports"), routineTurn(null));
  await f.db
    .update(desktopDevices)
    .set({ oneTaskAtATime: true })
    .where(eq(desktopDevices.id, x.identity.deviceId));
  expect(await rejection(x.owner.retryTurn(x.turnId))).toBeInstanceOf(ConflictError);
  expect(await rejection(x.owner.startFresh(x.turnId))).toBeInstanceOf(ConflictError);
  await f.db
    .update(desktopDevices)
    .set({ oneTaskAtATime: false })
    .where(eq(desktopDevices.id, x.identity.deviceId));
  await x.owner.retryTurn(x.turnId);
  expect((await x.turnRow(x.turnId)).status).toBe("assigned");
});

test("retry and start-fresh respect the agent limit across independent sessions", async () => {
  const x = await running();
  await x.attention();
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 1 })
    .where(eq(userAgents.id, x.agent.agentId));
  const other = await insertTurn(f.db, x.agent, routineTurn(null));
  expect(await rejection(x.owner.retryTurn(x.turnId))).toBeInstanceOf(ConflictError);
  expect(await rejection(x.owner.startFresh(x.turnId))).toBeInstanceOf(ConflictError);
  expect((await x.turnRow(x.turnId)).status).toBe("needs_attention");
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 2 })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.owner.retryTurn(x.turnId);
  expect((await x.turnRow(x.turnId)).status).toBe("assigned");
  expect((await x.turnRow(other.id)).status).toBe("running");
});

test("retry of a turn that waits only for uncertain input sends that input again", async () => {
  const x = await running();
  const itemId = await x.uncertain();
  const { result } = await x.owner.retryTurn(x.turnId);
  expect(result.turn).toMatchObject({ status: "completed", attempt: 1 });
  expect(await x.itemRow(itemId)).toMatchObject({
    status: "pending",
    turnId: null,
    steered: false,
  });
});

test("dismiss ends the turn and drops its batch", async () => {
  const x = await running();
  await x.attention();
  const { result } = await x.owner.dismissTurn(x.turnId);
  expect(result.turn.status).toBe("cancelled");
  const [batch] = x.claimed.items;
  expect(await x.itemRow(batch!.id)).toMatchObject({ status: "dropped", reason: "dismissed" });
});

test("dismiss drops uncertain input without reading item IDs or changing consumed input", async () => {
  const x = await running();
  const itemId = await x.uncertain();
  const recorded = recordQueries();
  await dismissTurn(recorded.db, x.identity, x.turnId);
  expect((await x.turnRow(x.turnId)).status).toBe("cancelled");
  expect(await x.itemRow(itemId)).toMatchObject({ status: "dropped", reason: "dismissed" });
  expect((await x.itemRow(x.claimed.items[0]!.id)).status).toBe("consumed");
  expect(recorded.queries.some((query) => selectsFrom(query, "agent_work_items"))).toBe(false);
});

test("start fresh resets the session and runs the turn again in the new generation", async () => {
  const x = await running();
  await x.attention();
  await x.owner.startFresh(x.turnId);
  const [session] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, x.claimed.session.id));
  expect(session).toMatchObject({ resetGeneration: 1, resetReason: "start_fresh" });
  expect(await x.turnRow(x.turnId)).toMatchObject({
    status: "assigned",
    attempt: 2,
    resetGeneration: 1,
  });
  const [synced] = await x.host.sync();
  expect(synced!.session).toMatchObject({ resetGeneration: 1, resetReason: "start_fresh" });
});

test("send now makes a held item available and interrupts the turn in its slot", async () => {
  const x = await running();
  await x.alice.sendMessage(x.dm.id, "Urgent", x.claimed.session.origin!.threadId!);
  await x.run((tx) =>
    steerTurn(
      tx,
      x.identity,
      x.turnId,
      { attempt: 1, harnessCanSteer: false, awaitingRequestIds: [] },
      new Date(Date.now() + 5_000),
    ),
  );
  const held = (await x.items()).find((item) => item.held)!;
  const { result } = await x.owner.sendNow(held.id);
  expect(result.interruptedTurnId).toBe(x.turnId);
  expect(result.item).toMatchObject({ held: false, status: "pending" });
  expect(Date.parse(result.item.availableAt)).toBeLessThanOrEqual(Date.now());
  expect(await x.turnRow(x.turnId)).toMatchObject({ status: "stopping", interruption: "owner" });
  expect(await rejection(x.bob.sendNow(held.id))).toBeInstanceOf(AccessDeniedError);
});

test("send now reads the session only for presence, not to recover its known ID", async () => {
  const x = await running();
  await x.alice.sendMessage(x.dm.id, "Urgent", x.claimed.session.origin!.threadId!);
  const pending = (await x.items()).find((item) => item.status === "pending")!;
  const recorded = recordQueries();
  const now = new Date();
  const interrupted = await sendNow(recorded.db, x.identity, pending.id, now);
  expect(interrupted).toBe(x.turnId);
  expect(await x.itemRow(pending.id)).toMatchObject({
    status: "pending",
    held: false,
    availableAt: now,
  });
  expect(await x.turnRow(x.turnId)).toMatchObject({ status: "stopping", interruption: "owner" });
  // Work budget: keep the presence lookup, but do not reselect the item's session for its ID.
  expect(recorded.queries.filter((query) => selectsFrom(query, "agent_sessions"))).toHaveLength(1);
});

test("resend and discard settle uncertain items; the turn settles when none is left", async () => {
  const x = await running();
  const itemId = await x.uncertain();
  const [batch] = x.claimed.items;
  expect(await rejection(x.owner.resendItem(batch!.id))).toBeInstanceOf(ConflictError);
  const { result } = await x.owner.discardItem(itemId);
  expect(result.item).toMatchObject({ status: "dropped", reason: "discarded" });
  expect((await x.turnRow(x.turnId)).status).toBe("completed");
  expect(await rejection(x.owner.resendItem(itemId))).toBeInstanceOf(ConflictError);
});

test.each(["pending", "confirmed_unconsumed"] as const)(
  "the owner removes %s work from the queue before it can be claimed",
  async (status) => {
    const x = await hostFixture(f);
    await x.alice.sendMessage(x.dm.id, "Do not run this");
    const [item] = await x.items();
    await f.db
      .update(agentWorkItems)
      .set({ status, held: true })
      .where(eq(agentWorkItems.id, item!.id));
    const owner = await ownerAgentWork(f.db, x.owner);
    const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
    expect(await rejection(bob.discardItem(item!.id))).toBeInstanceOf(AccessDeniedError);
    const removed = await owner.discardItem(item!.id);
    expect(removed.result.item).toMatchObject({
      status: "dropped",
      reason: "discarded",
      held: false,
    });
    expect(removed.hints).toContainEqual({
      audience: realtimeKeys.user("alice"),
      domain: "agent-work",
      workOrganizationId: f.orgA,
    });
    expect((await owner.agentActivity(x.agent.agentId)).queue).toEqual([]);
    expect(await x.claim()).toEqual([]);
    expect(await rejection(owner.discardItem(item!.id))).toBeInstanceOf(ConflictError);
  },
);

test("removing queued work cannot discard an item already taken by a turn", async () => {
  const x = await running();
  const item = x.claimed.items[0]!;
  expect(await rejection(x.owner.discardItem(item.id))).toBeInstanceOf(ConflictError);
  expect(await x.itemRow(item.id)).toMatchObject({ status: "submitted", turnId: x.turnId });
});

test("resend queues the uncertain item again and settles its turn", async () => {
  const x = await running();
  const itemId = await x.uncertain();
  const { result } = await x.owner.resendItem(itemId);
  expect(result.item).toMatchObject({ status: "pending", turnId: null, steered: false });
  expect((await x.turnRow(x.turnId)).status).toBe("completed");
});

test("a new topic resets the agent's DM sessions in the conversation", async () => {
  const x = await running();
  const { result } = await x.owner.newTopic(x.dm.id);
  expect(result.sessionIds).toEqual([x.claimed.session.id]);
  const [session] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, x.claimed.session.id));
  expect(session).toMatchObject({ resetGeneration: 1, resetReason: "new_topic" });
  const channel = await x.alice.createConversation({ kind: "channel", name: "general" });
  expect(await rejection(x.owner.newTopic(channel.id))).toBeInstanceOf(ValidationError);
  expect(await rejection(x.bob.newTopic(x.dm.id))).toBeInstanceOf(AccessDeniedError);
});
