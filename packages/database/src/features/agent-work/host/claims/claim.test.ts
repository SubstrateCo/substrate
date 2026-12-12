import { inboxLaneAgingMs, sessionKeys } from "@substrate/contracts/agent-work";

import { registerDevice } from "../../../../core/devices/repository";
import { agentTurns, userAgents, desktopDevices } from "../../../../schema";
import { hostFixture, soon } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { goalLimits } from "../../admission/goal-budget";
import { finishHeldTurn, recoverHeldTurn, startTurn } from "../lifecycle/lifecycle";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a timer shares the original token budget and cannot piggyback on a fresh owner request", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Investigate");
  const [first] = await x.claim();
  const id = first!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  const session = await x.session({ key: sessionKeys.dm(x.dm.id), kind: "dm" });
  await x.item(session, { source: "self_wake", setInTurnId: id });
  await x.run((tx) =>
    finishHeldTurn(tx, x.identity, id, {
      attempt: 1,
      status: "completed",
      outcome: "silent",
      error: null,
      attentionReason: null,
      interruption: null,
      usage: { totalTokens: goalLimits.tokens },
      consumedItemIds: [],
      stillQueuedItemIds: [],
    }),
  );
  expect(await x.claim()).toEqual([]);
  await x.alice.sendMessage(x.dm.id, "New goal");
  const fresh = await x.claim();
  expect(fresh.flatMap((turn) => turn.items.map((item) => item.source))).toEqual(["owner_message"]);
  const next = fresh[0]!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, next, { attempt: 1, droppedItemIds: [] }));
  await x.run((tx) =>
    finishHeldTurn(tx, x.identity, next, {
      attempt: 1,
      status: "completed",
      outcome: "silent",
      error: null,
      attentionReason: null,
      interruption: null,
      usage: null,
      consumedItemIds: [],
      stillQueuedItemIds: [],
    }),
  );
  expect(await x.claim()).toEqual([]);
});

const routineRef = () => ({
  source: "routine" as const,
  routineId: crypto.randomUUID(),
  revision: 1,
  scheduledAt: new Date().toISOString(),
});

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

test("On request + Act holds a due schedule, timer and interrupted request while new requests run", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ activity: "request", autonomy: "act" })
    .where(eq(userAgents.id, x.agent.agentId));
  const ref = routineRef();
  const routine = await x.session({ kind: "routine", key: sessionKeys.routine(ref.routineId) });
  await x.item(routine, ref);
  await x.alice.sendMessage(x.dm.id, "Investigate");
  const [first] = await x.claim();
  const id = first!.turn.id;
  const start = (attempt: number) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt, droppedItemIds: [] }));
  expect((await start(1)).status).toBe("running");
  const dm = await x.session({ kind: "dm", key: sessionKeys.dm(x.dm.id) });
  await x.item(dm, { source: "self_wake", setInTurnId: id });
  await x.run((tx) => recoverHeldTurn(tx, x.identity, id, { attempt: 1, unfinishedTool: false }));
  expect((await start(2)).status).toBe("interrupted");
  expect(await x.claim()).toEqual([]);
  await x.alice.sendMessage(x.dm.id, "Separate question");
  const fresh = await x.claim();
  expect(fresh.flatMap((turn) => turn.items.map((item) => item.source))).toEqual(["owner_message"]);
  expect(
    (await x.items())
      .filter((item) => item.status === "pending")
      .map((item) => item.source)
      .sort(),
  ).toEqual(["recovery", "routine", "self_wake"]);
});

test("On request permits a setup review but not its unattended retry", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ activity: "request", autonomy: "suggest" })
    .where(eq(userAgents.id, x.agent.agentId));
  const dm = await x.session({
    kind: "dm",
    key: sessionKeys.dm(x.dm.id),
    origin: { conversationId: x.dm.id, threadId: null },
  });
  await x.item(dm, { source: "subscription_review", reason: "setup", period: "setup" });
  const [claimed] = await x.claim();
  const id = claimed!.turn.id;
  const start = (attempt: number) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt, droppedItemIds: [] }));
  expect((await start(1)).status).toBe("running");
  await x.run((tx) => recoverHeldTurn(tx, x.identity, id, { attempt: 1, unfinishedTool: false }));
  expect((await start(2)).status).toBe("interrupted");
  expect(await x.claim()).toEqual([]);
});

test("an automatic retry cannot take the device slot reserved for direct requests", async () => {
  const x = await hostFixture(f);
  for (const agent of [await x.sibling("B"), await x.sibling("C")]) {
    const memory = await x.session(
      { kind: "memory", key: sessionKeys.memory(agent.agentId) },
      agent,
    );
    await x.item(memory, { source: "reflect", through: "1" });
  }
  const reviews = await x.claim();
  expect(reviews).toHaveLength(2);
  const start = (id: string, attempt: number) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt, droppedItemIds: [] }));
  for (const review of reviews) expect((await start(review.turn.id, 1)).status).toBe("running");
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

test("weekly review stays eligible at On request, setup alone can join a paused owner request", async () => {
  const x = await hostFixture(f);
  const dm = await x.session({
    kind: "dm",
    key: sessionKeys.dm(x.dm.id),
    origin: { conversationId: x.dm.id, threadId: null },
  });
  await f.db
    .update(userAgents)
    .set({ activity: "request", autonomy: "suggest" })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.db
    .update(desktopDevices)
    .set({ backgroundPaused: true })
    .where(eq(desktopDevices.id, x.identity.deviceId));
  for (const reason of ["weekly", "setup"] as const)
    await x.item(dm, { source: "subscription_review", reason, period: reason });
  await x.alice.sendMessage(x.dm.id, "Now");
  const [claimed] = await x.claim();
  expect(
    claimed!.items
      .map((item) =>
        item.sourceRef.source === "subscription_review" ? item.sourceRef.reason : item.source,
      )
      .sort(),
  ).toEqual(["owner_message", "setup"]);
  expect(
    (await x.items()).filter((item) => item.status === "pending").map((item) => item.sourceRef),
  ).toEqual([expect.objectContaining({ reason: "weekly" })]);
});

test("on request keeps upkeep autonomous, while a device pause holds even a claimed review", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ activity: "request", autonomy: "suggest" })
    .where(eq(userAgents.id, x.agent.agentId));
  const routine = await x.session({
    kind: "routine",
    key: sessionKeys.routine(crypto.randomUUID()),
  });
  await x.item(routine, routineRef());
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
  const second = await x.alice.sendMessage(x.dm.id, "Include risks");
  const now = new Date();
  const [claimed, ...rest] = await x.claim({}, now);
  expect(rest).toEqual([]);
  expect(claimed!.turn).toMatchObject({
    kind: "interactive",
    status: "assigned",
    nativeAccess: "host-tools",
    attempt: 1,
    handoff: false,
    folderKey: `main:${x.agent.agentId}`,
    leaseExpiresAt: new Date(now.getTime() + 3 * 60_000).toISOString(),
  });
  expect(claimed!.session).toMatchObject({
    key: sessionKeys.dm(x.dm.id),
    origin: { conversationId: x.dm.id, threadId: null },
    resetGeneration: 0,
  });
  expect(claimed!.items.map((item) => [item.sourceRef, item.status, item.body])).toEqual(
    [first, second].map((message) => [
      {
        source: "owner_message",
        messageId: message.id,
        conversationId: x.dm.id,
        threadId: null,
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
  await x.alice.sendMessage(x.dm.id, "Hello");
  const [first, second] = await x.claim();
  expect(first!.session.key).toBe(sessionKeys.dm(x.dm.id));
  expect(second!.session.key).toBe(routine.key);
  expect(second!.turn.folderKey).toBe(first!.turn.folderKey);
  await x.alice.sendMessage(x.dm.id, "Same conversation waits");
  expect(await x.claim()).toEqual([]);
  await f.db
    .update(agentTurns)
    .set({ status: "completed" })
    .where(eq(agentTurns.id, first!.turn.id));
  expect(await x.claim({ busySessionIds: [first!.session.id] })).toEqual([]);
  expect((await x.claim()).map((turn) => turn.session.key)).toEqual([first!.session.key]);
});

test("background work leaves a third device slot available for a direct request", async () => {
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
  expect(await x.claim()).toHaveLength(2);
  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, agents[3]!.agentId));
  expect(await x.claim()).toEqual([]);
  await x.alice.sendMessage(x.dm.id, "Direct request");
  expect((await x.claim()).map((row) => row.turn.kind)).toEqual(["interactive"]);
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
  for (let index = 0; index < 22; index++) await x.alice.sendMessage(x.dm.id, `Update ${index}`);
  const [turn] = await x.claim();
  expect(turn!.items).toHaveLength(20);
  expect((await x.items()).filter((item) => item.status === "pending")).toHaveLength(2);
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
  await x.alice.sendMessage(x.dm.id, "Hello");
  expect((await x.claim({}, now)).map((turn) => turn.session.key)).toEqual([
    sessionKeys.dm(x.dm.id),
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
  await x.alice.sendMessage(x.dm.id, "First");
  const [turn] = await x.claim();
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, turn!.turn.id));
  await x.alice.sendMessage(x.dm.id, "Second");
  expect(await x.claim()).toEqual([]);
});

test("a pending epoch handoff runs alone as an unattended handoff turn", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Owner message");
  const session = await x.session({ key: sessionKeys.dm(x.dm.id), kind: "dm" });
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
