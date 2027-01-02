import { inboxLaneAgingMs, sessionKeys } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { registerDevice } from "../../../../core/devices/repository";
import {
  agentRoutines,
  agentTurns,
  agentWorkItems,
  userAgents,
  desktopDevices,
} from "../../../../schema";
import { finishInput, hostFixture, soon } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { refillMs } from "../../admission/device-budget";
import { ensureThreadFollow } from "../../subscriptions/automatic";
import { finishHeldTurn, recoverHeldTurn, startTurn } from "../lifecycle/lifecycle";
import { claimTurns } from "./claim";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a timer shares the original start budget and cannot piggyback on a fresh owner request", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Investigate");
  const [first] = await x.claim();
  const id = first!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  const session = await x.session({ key: sessionKeys.dm(root.id), kind: "dm" });
  await x.item(session, { source: "self_wake", setInTurnId: id });
  await x.run((tx) => finishHeldTurn(tx, x.identity, id, finishInput("silent")));
  await f.db
    .update(agentTurns)
    .set({ goalStarts: defaultExecutionLimits.starts })
    .where(eq(agentTurns.id, id));
  expect(await x.claim()).toEqual([]);
  await x.alice.sendMessage(x.dm.id, "New goal", root.id);
  const fresh = await x.claim();
  expect(fresh.flatMap((turn) => turn.items.map((item) => item.source))).toEqual(["owner_message"]);
  const next = fresh[0]!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, next, { attempt: 1, droppedItemIds: [] }));
  await x.run((tx) => finishHeldTurn(tx, x.identity, next, finishInput("silent")));
  expect(await x.claim()).toEqual([]);
});

const routineRef = () => ({
  source: "routine" as const,
  routineId: crypto.randomUUID(),
  revision: 1,
  scheduledAt: new Date().toISOString(),
});

for (const scenario of [
  { active: false, hold: null },
  { active: true, hold: null },
  { active: true, hold: "stop" },
  { active: true, hold: "budget" },
] as const) {
  const { active, hold } = scenario;
  test(`queued peer work after routine expiry: ${active ? "active" : "implicit"} collaboration, ${hold ?? "no hold"}`, async () => {
    const x = await hostFixture(f);
    const peer = await x.sibling("Editor");
    const channel = await x.alice.createConversation({ kind: "channel", name: "Research" });
    await x.alice.addAgent(channel.id, x.agent.agentId);
    await x.alice.addAgent(channel.id, peer.agentId);
    const message = await x.alice.sendMessage(channel.id, "Research this");
    const ref = routineRef();
    const routine = await x.session({
      kind: "routine",
      key: sessionKeys.routine(ref.routineId),
      destination: { conversationId: channel.id, threadId: null },
    });
    await x.item(routine, ref);
    const [first] = await x.claim();
    const rootId = first!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, rootId, { attempt: 1, droppedItemIds: [] }));
    const watch = await x.run((tx) =>
      ensureThreadFollow(
        tx,
        {
          organizationId: f.orgA,
          userAgentId: peer.agentId,
          agentActorEntityId: peer.actorId,
          ownerUserId: "alice",
        },
        channel.id,
        message.id,
      ),
    );
    const session = await x.session(
      {
        kind: "subscription",
        key: sessionKeys.subscription(watch.id),
        origin: { conversationId: channel.id, threadId: null },
        destination: { conversationId: channel.id, threadId: null },
      },
      peer,
    );
    const item = await x.item(session, {
      source: "subscription_event",
      subscriptionId: watch.id,
      revision: watch.revision,
      messageIds: [message.id],
      activityIds: [],
      more: 0,
    });
    await f.db
      .update(agentWorkItems)
      .set({ goalTurnId: rootId, collaborationRootTurnId: rootId })
      .where(eq(agentWorkItems.id, item.id));
    await x.run((tx) => finishHeldTurn(tx, x.identity, rootId, finishInput("silent")));
    if (active)
      await f.db
        .update(agentTurns)
        .set({ collaborationState: "active" })
        .where(eq(agentTurns.id, rootId));
    await f.db
      .update(agentRoutines)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(agentRoutines.id, ref.routineId));
    if (hold)
      await f.db
        .update(agentTurns)
        .set(
          hold === "stop"
            ? { interruption: "stop" }
            : { goalToolCalls: defaultExecutionLimits.tools },
        )
        .where(eq(agentTurns.id, rootId));
    const claims = await x.claim();
    if (hold) {
      expect(claims).toEqual([]);
      expect(await x.itemRow(item.id)).toMatchObject({ status: "pending" });
      return;
    }
    expect(claims.flatMap((claim) => claim.items.map((queued) => queued.id))).toEqual([item.id]);
    const turn = claims[0]!.turn;
    await x.run((tx) => startTurn(tx, x.identity, turn.id, { attempt: 1, droppedItemIds: [] }));
    expect(await x.turnRow(turn.id)).toMatchObject({
      status: "running",
      goalTurnId: rootId,
      collaborationRootTurnId: rootId,
    });
  });
}

test("automatic recovery of a direct turn waits during pause and resumes once", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const id = claimed!.turn.id;
  const start = (attempt: number) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt, droppedItemIds: [] }));
  await start(1);
  await x.run((tx) => recoverHeldTurn(tx, x.identity, id, { attempt: 1, unfinishedTool: false }));
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await pause(true);
  expect((await start(2)).status).toBe("interrupted");
  expect(await x.claim()).toEqual([]);
  await pause(false);
  expect((await x.claim()).flatMap((row) => row.items.map((item) => item.source))).toEqual([
    "recovery",
  ]);
  expect(await x.claim()).toEqual([]);
});

test("turning off proactive assistance still delivers scheduled work", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  const ref = routineRef();
  const routine = await x.session({ kind: "routine", key: sessionKeys.routine(ref.routineId) });
  await x.item(routine, ref);
  expect((await x.claim()).map((row) => row.session.kind)).toEqual(["routine"]);
});

test("an automatic retry cannot take the agent slot reserved for direct requests", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 3 })
    .where(eq(userAgents.id, x.agent.agentId));
  for (let i = 0; i < 2; i++) {
    const ref = routineRef();
    await x.item(
      await x.session({ kind: "routine", key: sessionKeys.routine(ref.routineId) }),
      ref,
    );
  }
  expect(await x.claim()).toHaveLength(2);
  const start = (id: string, attempt: number) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt, droppedItemIds: [] }));
  await x.alice.sendMessage(x.dm.id, "First");
  const [direct] = await x.claim();
  const id = direct!.turn.id;
  await start(id, 1);
  await x.run((tx) => recoverHeldTurn(tx, x.identity, id, { attempt: 1, unfinishedTool: false }));
  expect((await start(id, 2)).status).toBe("interrupted");
  await x.alice.sendMessage(x.dm.id, "Second");
  expect((await x.claim()).flatMap((turn) => turn.items.map((item) => item.source))).toEqual([
    "owner_message",
  ]);
  expect(
    (await x.items()).filter((item) => item.source === "recovery" && item.status === "pending"),
  ).toHaveLength(1);
});

test("during pause, setup runs separately from a DM thread and weekly review waits", async () => {
  const x = await hostFixture(f);
  const dm = await x.session({
    kind: "dm",
    key: sessionKeys.dm(x.dm.id),
    origin: { conversationId: x.dm.id, threadId: null },
  });
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.db
    .update(desktopDevices)
    .set({ backgroundPaused: true })
    .where(eq(desktopDevices.id, x.identity.deviceId));
  for (const reason of ["weekly", "setup"] as const)
    await x.item(dm, { source: "subscription_review", reason, period: reason });
  await x.alice.sendMessage(x.dm.id, "Now");
  const [claimed, setup] = await x.claim();
  expect(claimed!.items.map((item) => item.source)).toEqual(["owner_message"]);
  expect(setup!.session.id).toBe(dm.id);
  expect(setup!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ reason: "setup" }),
  ]);
  expect(
    (await x.items()).filter((item) => item.status === "pending").map((item) => item.sourceRef),
  ).toEqual([expect.objectContaining({ reason: "weekly" })]);
});

test("disabling proactive assistance keeps upkeep autonomous, while a device pause holds even a claimed review", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  const memory = await x.session({ kind: "memory", key: sessionKeys.memory(x.agent.agentId) });
  await x.item(memory, { source: "reflect", through: "1" });
  const claimed = await x.claim();
  expect(claimed.map((row) => row.session.kind)).toEqual(["memory"]);
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await pause(true);
  const start = await x.run((tx) =>
    startTurn(tx, x.identity, claimed[0]!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  expect(start.status).not.toBe("running");
  await x.alice.sendMessage(x.dm.id, "Run now");
  expect((await x.claim()).flatMap((row) => row.items.map((item) => item.source))).toEqual([
    "owner_message",
  ]);
  await pause(false);
  expect((await x.claim()).map((row) => row.session.kind)).toEqual(["memory"]);
});

test("a claim batches the session's owner messages into one interactive turn leased by the device", async () => {
  const x = await hostFixture(f);
  const first = await x.alice.sendMessage(x.dm.id, "Summarize the week");
  const second = await x.alice.sendMessage(x.dm.id, "Include risks", first.id);
  const now = new Date();
  const [claimed, ...rest] = await x.claim({}, now);
  expect(rest).toEqual([]);
  expect(claimed!.turn).toMatchObject({
    kind: "interactive",
    status: "assigned",
    attempt: 1,
    handoff: false,
    folderKey: `main:${x.agent.agentId}`,
    leaseExpiresAt: new Date(now.getTime() + 3 * 60_000).toISOString(),
  });
  expect(claimed!.session).toMatchObject({
    key: sessionKeys.dm(first.id),
    origin: { conversationId: x.dm.id, threadId: first.id },
    resetGeneration: 0,
  });
  expect(claimed!.items.map((item) => [item.sourceRef, item.status, item.body])).toEqual(
    [first, second].map((message) => [
      {
        source: "owner_message",
        messageId: message.id,
        conversationId: x.dm.id,
        threadId: message.threadId,
        reason: "direct_message",
      },
      "submitted",
      null,
    ]),
  );
  expect((await x.turnRow(claimed!.turn.id)).leaseDeviceId).toBe(x.agent.device.id);
});

test("independent sessions share the agent folder and run concurrently", async () => {
  const x = await hostFixture(f);
  const routine = await x.session({
    key: sessionKeys.routine(crypto.randomUUID()),
    kind: "routine",
  });
  await x.item(routine, routineRef());
  const root = await x.alice.sendMessage(x.dm.id, "Hello");
  const [first, second] = await x.claim();
  expect(first!.session.key).toBe(sessionKeys.dm(root.id));
  expect(second!.session.key).toBe(routine.key);
  expect(second!.turn.folderKey).toBe(first!.turn.folderKey);
  await x.alice.sendMessage(x.dm.id, "Same thread waits", root.id);
  expect(await x.claim()).toEqual([]);
  await f.db
    .update(agentTurns)
    .set({ status: "completed" })
    .where(eq(agentTurns.id, first!.turn.id));
  expect(await x.claim({ busySessionIds: [first!.session.id] })).toEqual([]);
  expect((await x.claim()).map((turn) => turn.session.key)).toEqual([first!.session.key]);
});

test("one task at a time prioritizes direct work and queues other agents until the desktop is free", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(desktopDevices)
    .set({ oneTaskAtATime: true })
    .where(eq(desktopDevices.id, x.identity.deviceId));
  const sibling = await x.sibling("Reports");
  const routine = await x.session(
    { key: sessionKeys.routine(crypto.randomUUID()), kind: "routine" },
    sibling,
  );
  await x.item(routine, routineRef());
  await x.alice.sendMessage(x.dm.id, "Direct request");
  const turns = await x.claim();
  expect(turns.map(({ turn }) => turn.kind)).toEqual(["interactive"]);
  expect(await x.claim()).toEqual([]);
  await f.db
    .update(agentTurns)
    .set({ status: "completed" })
    .where(eq(agentTurns.id, turns[0]!.turn.id));
  const another = await x.session({
    key: sessionKeys.routine(crypto.randomUUID()),
    kind: "routine",
  });
  await x.item(another, routineRef());
  const claimed = (await Promise.all([x.claim(), x.claim()])).flat();
  expect(claimed).toHaveLength(1);
  expect(await x.claim()).toEqual([]);
});

test("agents share a desktop but each reserves its own eighth slot for direct requests", async () => {
  const x = await hostFixture(f);
  const agents = [x.agent, ...(await Promise.all(["B", "C", "D"].map((name) => x.sibling(name))))];
  for (const agent of agents) {
    const routine = await x.session(
      { key: sessionKeys.routine(crypto.randomUUID()), kind: "routine" },
      agent,
    );
    await x.item(routine, routineRef());
  }
  const laptop = await registerDevice(f.db, "alice", {
    installationId: crypto.randomUUID(),
    name: "Other laptop",
    platform: "win32",
  });
  expect(await x.claim({}, soon(), { ...x.identity, deviceId: laptop.id })).toEqual([]);
  await f.db
    .update(userAgents)
    .set({ enabled: false })
    .where(eq(userAgents.id, agents[3]!.agentId));
  const first = await x.claim();
  expect(first).toHaveLength(3);
  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, agents[3]!.agentId));
  const second = await x.claim();
  expect(second).toHaveLength(1);
  for (let i = 0; i < 7; i++) {
    const ref = routineRef();
    await x.item(
      await x.session({ kind: "routine", key: sessionKeys.routine(ref.routineId) }),
      ref,
    );
  }
  const now = soon();
  const third = await x.claim({}, now);
  expect(third).toHaveLength(2);
  for (const { turn } of [...first, ...second, ...third])
    await x.run((tx) =>
      startTurn(tx, x.identity, turn.id, { attempt: 1, droppedItemIds: [] }, now),
    );
  const afterRefill = new Date(+now + 6 * refillMs);
  expect(await x.claim({}, afterRefill)).toHaveLength(4);
  await x.alice.sendMessage(x.dm.id, "Direct request");
  expect((await x.claim({}, afterRefill)).map((row) => row.turn.kind)).toEqual(["interactive"]);
  await x.alice.sendMessage(x.dm.id, "Next request");
  expect(await x.claim({}, afterRefill)).toEqual([]);
});

test("custom capacity reserves a direct turn and unlimited still respects device starts", async () => {
  const x = await hostFixture(f);
  const setLimit = (maxConcurrentTurns: number | null) =>
    f.db.update(userAgents).set({ maxConcurrentTurns }).where(eq(userAgents.id, x.agent.agentId));
  await setLimit(5);
  for (let i = 0; i < 8; i++) {
    const ref = routineRef();
    const session = await x.session({ kind: "routine", key: sessionKeys.routine(ref.routineId) });
    await x.item(session, ref);
  }
  const first = await x.claim();
  expect(first).toHaveLength(4);
  const root = await x.alice.sendMessage(x.dm.id, "Direct request");
  expect((await x.claim()).map(({ turn }) => turn.kind)).toEqual(["interactive"]);
  await x.alice.sendMessage(x.dm.id, "Same session still waits", root.id);
  await setLimit(null);
  expect((await x.claim()).map(({ session }) => session.kind)).toEqual(["routine", "routine"]);
  expect(await x.claim()).toEqual([]);
  const now = soon();
  for (const { turn } of first)
    await x.run((tx) =>
      startTurn(tx, x.identity, turn.id, { attempt: 1, droppedItemIds: [] }, now),
    );
  const afterRefill = await x.claim({}, new Date(+now + 2 * refillMs));
  expect(afterRefill.map(({ session }) => session.kind)).toEqual(["routine", "routine"]);
});

test("the per-agent limit bounds parallel sessions and lowering it drains current turns", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 2 })
    .where(eq(userAgents.id, x.agent.agentId));
  for (let index = 0; index < 3; index++) {
    const session = await x.session({
      key: sessionKeys.routine(crypto.randomUUID()),
      kind: "routine",
    });
    await x.item(session, routineRef());
  }
  const turns = await x.claim();
  expect(turns).toHaveLength(2);
  expect(await x.claim()).toEqual([]);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 1 })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.db
    .update(agentTurns)
    .set({ status: "completed" })
    .where(eq(agentTurns.id, turns[0]!.turn.id));
  expect(await x.claim()).toEqual([]);
  await f.db
    .update(agentTurns)
    .set({ status: "completed" })
    .where(eq(agentTurns.id, turns[1]!.turn.id));
  expect(await x.claim()).toHaveLength(1);
});

test("a batch holds at most 20 items; the rest wait for the next turn", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Update 0");
  for (let index = 1; index < 22; index++)
    await x.alice.sendMessage(x.dm.id, `Update ${index}`, root.id);
  await x.run(async (tx) => {
    const [turn] = await claimTurns(tx, x.identity, {}, soon());
    expect(turn!.items).toHaveLength(20);
    const available = await f.db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(eq(agentWorkItems.status, "pending"))
      .for("update", { skipLocked: true });
    expect(available).toHaveLength(2);
  });
  expect((await x.items()).filter((item) => item.status === "pending")).toHaveLength(2);
});

test("one available slot locks only the winner, skipping busy and contended sessions", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 1 })
    .where(eq(userAgents.id, x.agent.agentId));
  const now = soon();
  const items: (typeof agentWorkItems.$inferSelect)[] = [];
  for (let index = 0; index < 6; index++) {
    const ref = routineRef();
    const session = await x.session({ key: sessionKeys.routine(ref.routineId), kind: "routine" });
    items.push(await x.item(session, ref, { availableAt: new Date(+now - 6 + index) }));
  }
  await x.run(async (holder) => {
    await holder
      .update(agentWorkItems)
      .set({ body: "Updated" })
      .where(eq(agentWorkItems.id, items[1]!.id));
    await x.run(async (tx) => {
      const [turn] = await claimTurns(
        tx,
        x.identity,
        { busySessionIds: [items[0]!.sessionId] },
        now,
      );
      expect(turn!.items.map((item) => item.id)).toEqual([items[2]!.id]);
      const available = await f.db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .for("update", { skipLocked: true });
      expect(available.map(({ id }) => id).sort()).toEqual(
        [items[0]!, ...items.slice(3)].map(({ id }) => id).sort(),
      );
    });
  });
});

test("competing claims keep the agent limit and claim each session once", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 2 })
    .where(eq(userAgents.id, x.agent.agentId));
  for (let index = 0; index < 5; index++) {
    const session = await x.session({
      key: sessionKeys.routine(crypto.randomUUID()),
      kind: "routine",
    });
    await x.item(session, routineRef());
  }
  const turns = (await Promise.all([x.claim(), x.claim(), x.claim()])).flat();
  expect(turns).toHaveLength(2);
  expect(new Set(turns.map((turn) => turn.session.id)).size).toBe(2);
  expect(await x.claim()).toEqual([]);
});

test("owner work goes first, and background work moves up a lane for every 10 minutes it waits", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 1 })
    .where(eq(userAgents.id, x.agent.agentId));
  const routine = await x.session({
    key: sessionKeys.routine(crypto.randomUUID()),
    kind: "routine",
  });
  const now = soon();
  const tick = await x.item(routine, routineRef(), {
    availableAt: new Date(now.getTime() - inboxLaneAgingMs),
  });
  const root = await x.alice.sendMessage(x.dm.id, "Hello");
  expect((await x.claim({}, now)).map((turn) => turn.session.key)).toEqual([
    sessionKeys.dm(root.id),
  ]);
  await f.db.update(agentTurns).set({ status: "completed" });
  await x.alice.sendMessage(x.dm.id, "Again");
  const later = new Date(now.getTime() + inboxLaneAgingMs);
  expect((await x.claim({}, later)).map((turn) => turn.items.map((item) => item.id))).toEqual([
    [tick.id],
  ]);
});

test("a session whose turn needs the owner waits until the owner resolves it", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "First");
  const [turn] = await x.claim();
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, turn!.turn.id));
  await x.alice.sendMessage(x.dm.id, "Second", root.id);
  expect(await x.claim()).toEqual([]);
});

test("a pending epoch handoff runs alone as an unattended handoff turn", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Owner message");
  const session = await x.session({ key: sessionKeys.dm(root.id), kind: "dm" });
  const epoch = await x.item(session, { source: "epoch", fromEpoch: 0 }, { body: "Hand off" });
  const [handoff] = await x.claim();
  expect(handoff!.turn).toMatchObject({ handoff: true, kind: "unattended" });
  expect(handoff!.items.map((item) => [item.id, item.body])).toEqual([[epoch.id, "Hand off"]]);
});

test("an agent without a home that has work waiting moves to the claiming device", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.alice.sendMessage(x.dm.id, "Hello");
  expect(await x.claim()).toHaveLength(1);
  const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
  expect(agent!.homeDeviceId).toBe(x.agent.device.id);
});
