import { sessionKeys, type TurnProgressState } from "@substrate/contracts/agent-work";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { registerDevice } from "../../core/devices/repository";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { agentSessions, agentTurns, agentWorkItems, userAgents } from "../../schema";
import { finishInput, hostFixture, soon } from "../../testing/agent-work/host";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { insertTurn, threadTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../testing/locks";
import { explainAnalyze, planNodes, rowsVisited, type PlanNode } from "../../testing/plans";
import { queryWrites, recordQueries, selectsFrom } from "../../testing/queries";
import { probeHost, reconcileHost } from "./host/claims/reconcile";
import { createHostRepository } from "./host/repository";
import { agentActivity, conversationWork } from "./owner/views";
import { ensureSession } from "./queue/sessions";
import { cancelWake, setWake } from "./queue/wakes";
import { subscriptionEventBodies } from "./subscriptions/events/delivery";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

const idleInput = { busySessionIds: [], turns: [] };

test("idle reconciliation is one read-only probe", async () => {
  const x = await hostFixture(f);
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    createHostRepository(recorded.db, x.identity).reconcile(idleInput),
  );
  expect(measured.result).toEqual({
    result: { turns: [], inputs: [], nextAvailableAt: null },
    hints: [],
  });
  expect(measured.statements).toBe(1);
  expect(recorded.queries).toHaveLength(1);
  expect(queryWrites(recorded.queries[0]!)).toEqual([]);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  // Count even unexecuted branches: PostgreSQL plans them on an empty queue too.
  expect(planNodes(plan).length).toBeLessThan(100);
});

test("a probed reconciliation claims work and returns the same leased turn", async () => {
  const claims = await hostFixture(f);
  await claims.alice.sendMessage(claims.dm.id, "Start");
  const claimed = await createHostRepository(f.db, claims.identity).reconcile(idleInput);
  expect(claimed.result.turns).toHaveLength(1);
  const again = await createHostRepository(f.db, claims.identity).reconcile(idleInput);
  expect(again.result.turns.map(({ turn }) => turn.id)).toEqual(
    claimed.result.turns.map(({ turn }) => turn.id),
  );
});

test("a probed reconciliation adopts queued work on the owner's sole bundled desktop", async () => {
  const homeless = await hostFixture(f, "Homeless");
  await homeless.alice.sendMessage(homeless.dm.id, "Adopt me");
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, homeless.agent.agentId));
  const adopted = await createHostRepository(f.db, homeless.identity).reconcile(idleInput);
  expect(adopted.result.turns).toHaveLength(1);
  const [agent] = await f.db
    .select({ home: userAgents.homeDeviceId })
    .from(userAgents)
    .where(eq(userAgents.id, homeless.agent.agentId));
  expect(agent!.home).toBe(homeless.identity.deviceId);
});

test("a probed reconciliation sweeps an expired lease and reclaims the work", async () => {
  const moved = await hostFixture(f, "Moved");
  await moved.alice.sendMessage(moved.dm.id, "Move me");
  const [lost] = await moved.claim();
  const desktop = await registerDevice(f.db, "alice", {
    installationId: crypto.randomUUID(),
    name: "Desktop",
    platform: "linux",
  });
  await f.db
    .update(agentTurns)
    .set({ leaseDeviceId: desktop.id, leaseExpiresAt: new Date(Date.now() - 1_000) })
    .where(eq(agentTurns.id, lost!.turn.id));
  const swept = await createHostRepository(f.db, moved.identity).reconcile(idleInput);
  expect((await moved.turnRow(lost!.turn.id)).status).toBe("cancelled");
  expect(swept.result.turns).toHaveLength(1);
  expect(swept.result.turns[0]!.turn.id).not.toBe(lost!.turn.id);
});

test("claim reconciliation hydrates its live work once", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Start");
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    recorded.db.transaction((tx) =>
      reconcileHost(tx, x.identity, { busySessionIds: [], turns: [] }, soon()),
    ),
  );
  expect(measured.result.turns).toHaveLength(1);
  expect(measured.result.turns[0]!.items[0]!.source).toBe("owner_message");
  expect(measured.statements).toBeLessThanOrEqual(12);
  expect(recorded.queries.length).toBeLessThanOrEqual(10);
});

test("host, wake, memory review and subscription review checks do not scan an agent's history", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Seed");
  const [seed] = await x.items();
  const now = new Date();
  const history = Array.from({ length: 5_000 }, (_, i) => ({
    ...seed!,
    id: undefined,
    dedupeKey: `history-${i}`,
    status: "consumed" as const,
    createdAt: new Date(now.getTime() - i * 60_000),
  }));
  const other = await x.sibling("Other agent");
  const session = await x.session({ key: sessionKeys.dm(crypto.randomUUID()), kind: "dm" }, other);
  const rows = [
    ...history,
    ...history.map((item, i) => ({
      ...item,
      userAgentId: other.agentId,
      agentActorEntityId: other.actorId,
      sessionId: session.id,
      dedupeKey: `other-${i}`,
    })),
  ];
  for (let start = 0; start < rows.length; start += 1_000)
    await f.db.insert(agentWorkItems).values(rows.slice(start, start + 1_000));
  await f.db.execute(sql`ANALYZE agent_work_items`);
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const checks = [
    sql`SELECT id FROM agent_work_items WHERE organization_id = ${seed!.organizationId}
      AND user_agent_id = ${seed!.userAgentId} AND source = 'reflect'`,
    sql`SELECT 1 FROM agent_work_items WHERE organization_id = ${seed!.organizationId}
      AND user_agent_id = ${seed!.userAgentId} AND source = 'subscription_review'
      AND created_at >= ${since.toISOString()}::timestamptz`,
  ];
  for (const check of checks) {
    const [row] = await f.db.execute<{ "QUERY PLAN": [{ Plan: PlanNode }] }>(
      sql`EXPLAIN (ANALYZE, FORMAT JSON) ${check}`,
    );
    expect(rowsVisited(row!["QUERY PLAN"][0].Plan)).toBeLessThan(10);
  }
  await f.db
    .update(agentWorkItems)
    .set({ status: "consumed" })
    .where(eq(agentWorkItems.id, seed!.id));
  const recorded = recordQueries();
  expect(await probeHost(recorded.db, x.identity)).toEqual({ work: false, nextAvailableAt: null });
  expect(recorded.queries).toHaveLength(1);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "agent_work_items")).toBeLessThan(
    10,
  );

  const [wakeSession] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, seed!.sessionId));
  const root = await insertTurn(f.db, x.agent, {
    key: wakeSession!.key,
    kind: "interactive",
    origin: { conversationId: x.dm.id, threadId: null },
  });
  const host = createHostRepository(f.db, x.identity);
  const input = {
    requestId: crypto.randomUUID(),
    at: new Date(Date.now() + 5 * 60_000),
    note: "Check again",
  };
  const wake = await x.run((tx) => setWake(tx, wakeSession!, root.id, input));
  // Replay a cancelled wake to skip the pending-wake fast path and exercise deduplication.
  expect(await cancelWake(f.db, eq(agentWorkItems.id, wake.id))).toBe(true);
  const replay = recordQueries();
  expect(await setWake(replay.db, wakeSession!, root.id, input)).toMatchObject({
    id: wake.id,
    status: "dropped",
    parentTurnId: root.id,
  });
  await expectHistoryBudget(replay, '"parent_turn_id" =');

  const timer = await x.run((tx) =>
    setWake(tx, wakeSession!, root.id, { ...input, requestId: crypto.randomUUID() }),
  );
  await host.finish(root.id, finishInput());
  const [check] = await x.claim({}, new Date(timer.availableAt.getTime() + 1000));
  expect(check!.items.map((item) => item.id)).toEqual([timer.id]);
  await host.start(check!.turn.id, { attempt: 1, droppedItemIds: [] });
  const followup = recordQueries();
  const next = await setWake(followup.db, wakeSession!, check!.turn.id, {
    requestId: crypto.randomUUID(),
    at: new Date(Date.now() + 15 * 60_000),
    note: "One follow-up",
  });
  expect(next).toMatchObject({
    source: "self_wake",
    parentTurnId: check!.turn.id,
    status: "pending",
  });
  await expectHistoryBudget(followup, '"parent_turn_id" in', "with recursive ancestors");
  await expectHistoryBudget(followup, "group by", "with recursive ancestors");
});

async function expectHistoryBudget(
  recorded: ReturnType<typeof recordQueries>,
  ...fragments: string[]
) {
  const index = recorded.queries.findIndex(
    (query) =>
      selectsFrom(query, "agent_work_items") && fragments.every((part) => query.includes(part)),
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const query = recorded.queries[index]!;
  expect(queryWrites(query)).toEqual([]);
  const plan = await explainAnalyze(query, recorded.parameters[index]!);
  const queue = (node: PlanNode) => node["Relation Name"] === "agent_work_items";
  expect(planNodes(plan).some(queue)).toBe(true);
  expect(rowsVisited(plan, queue)).toBeLessThan(10);
}

test("an existing agent session is read once, and a new one is written once", async () => {
  const x = await hostFixture(f);
  const input = { key: sessionKeys.routine(crypto.randomUUID()), kind: "routine" as const };
  const created = await measureDatabaseWork(() => x.session(input));
  const again = await measureDatabaseWork(() => x.session(input));
  expect(again.result).toEqual(created.result);
  expect(created.statements).toBe(2);
  expect(again.statements).toBe(1);
});

test("concurrent creation of one session returns the winning row to both callers", async () => {
  const x = await hostFixture(f);
  const input = { key: sessionKeys.routine(crypto.randomUUID()), kind: "routine" as const };
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const creating = f.db.transaction(async (tx) => {
    const session = await ensureSession(
      tx,
      {
        organizationId: f.orgA,
        userAgentId: x.agent.agentId,
        agentActorEntityId: x.agent.actorId,
        ownerUserId: "alice",
      },
      input,
      new Date(),
    );
    held.resolve(await backendOf(tx));
    await release.promise;
    return session;
  });
  let raced: ReturnType<typeof x.session> | undefined;
  try {
    const holder = await held.promise;
    raced = x.session(input);
    await untilBlockedBy(holder, raced);
  } finally {
    release.resolve();
    await creating;
  }
  const first = await creating;
  const second = await raced;
  expect(second).toEqual(first);
  const rows = await f.db
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(eq(agentSessions.key, input.key));
  expect(rows).toEqual([{ id: first.id }]);
});

test("host start and progress return the turn status from their writes", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const turnId = claimed!.turn.id;
  const recorded = recordQueries();
  const host = createHostRepository(recorded.db, x.identity);
  const statusReads = () =>
    recorded.queries.filter((query) => query.startsWith('select "status" from "agent_turns"'))
      .length;
  const started = await measureDatabaseWork(() =>
    host.start(turnId, { attempt: 1, droppedItemIds: [] }),
  );
  expect(started.result.result).toEqual({ status: "running" });
  const presence: RealtimeHint = {
    audience: realtimeKeys.conversation(x.dm.id),
    domain: "messaging",
    scope: "agent-presence",
    conversationId: x.dm.id,
  };
  expect(started.result.hints).toContainEqual(presence);
  // Includes one guarded lifecycle charge for the goal's model start.
  expect(started.statements).toBeLessThanOrEqual(8);
  const report = (input: { activity?: string; state?: TurnProgressState }) =>
    measureDatabaseWork(() => host.progress(turnId, { attempt: 1, consumedItemIds: [], ...input }));
  const reading = await report({ activity: "Reading" });
  expect(reading.result.result).toEqual({ status: "running" });
  expect((await report({ state: "waiting" })).result.result).toEqual({ status: "waiting" });
  expect((await report({ state: "running" })).result.result).toEqual({ status: "running" });
  expect(statusReads()).toBe(0);
  expect(reading.statements).toBeLessThanOrEqual(4);
  expect(reading.result.hints).toEqual([
    expect.objectContaining({ domain: "agent-work", scope: "activity" }),
  ]);
  const same = await report({ activity: "Reading" });
  expect(same.result.hints).toEqual([]);
  expect(same.statements).toBeLessThanOrEqual(3);
  const beforeStale = await x.turnRow(turnId);
  const stale = await host.progress(turnId, {
    attempt: 2,
    consumedItemIds: [],
    activity: "Stale activity",
    usage: { inputTokens: 999 },
    wrappedUp: true,
  });
  expect(stale.result).toEqual({ status: "running" });
  const afterStale = await x.turnRow(turnId);
  expect({
    activity: afterStale.activity,
    usage: afterStale.usage,
    autoContinue: afterStale.autoContinue,
    leaseExpiresAt: afterStale.leaseExpiresAt,
  }).toEqual({
    activity: beforeStale.activity,
    usage: beforeStale.usage,
    autoContinue: beforeStale.autoContinue,
    leaseExpiresAt: beforeStale.leaseExpiresAt,
  });
  const finished = await measureDatabaseWork(() => host.finish(turnId, finishInput()));
  expect(finished.result.result).toMatchObject({ status: "completed" });
  expect(finished.result.hints).toContainEqual(presence);
  // Finish also charges the goal's usage and reads its tool and output evidence once.
  expect(finished.statements).toBeLessThanOrEqual(12);
});

test("activity batches current and historical turn details without reading sibling status", async () => {
  const x = await hostFixture(f);
  await x.sibling("Other agent");
  await x.alice.sendMessage(x.dm.id, "Start");
  const [claimed] = await x.claim();
  const historical = [];
  for (let index = 0; index < 2; index++) {
    const turn = await insertTurn(f.db, x.agent, {
      key: sessionKeys.routine(crypto.randomUUID()),
      kind: "interactive",
      origin: null,
    });
    await f.db
      .update(agentTurns)
      .set({ status: "completed", createdAt: new Date(index * 1000) })
      .where(eq(agentTurns.id, turn.id));
    historical.unshift(turn.id);
  }
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const measured = await measureDatabaseWork(() => agentActivity(ctx, x.owner, x.agent.agentId));
  expect(measured.result.currentTurns.map((turn) => turn.id)).toEqual([claimed!.turn.id]);
  expect(measured.result.turns.map((turn) => turn.id)).toEqual(historical);
  expect(measured.result.currentTurns[0]!.itemIds).toEqual(claimed!.items.map((item) => item.id));
  expect(measured.result.subjects[claimed!.turn.id]).toBe("Start");
  expect(recorded.queries.filter((query) => query.includes('"instructions"'))).toEqual([]);
  expect(measured.statements).toBeLessThanOrEqual(17);
  expect(recorded.queries.length).toBeLessThanOrEqual(17);
});

test("owner views check each conversation's visibility and read turn sources once", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  const spec = threadTurn(x.dm.id, root.id);
  const sent = await x.call("reply", { requestId: crypto.randomUUID(), body: "Done" }, spec);
  const probes = (queries: string[]) =>
    queries.filter(
      (query) =>
        query.startsWith('select "id" from "messaging_conversations"') ||
        (query.startsWith("select array_to_json(array") &&
          query.includes('from "messaging_conversations"')),
    );
  const sourceReads = (queries: string[]) =>
    queries.filter((query) => query.startsWith('select "agent_turn_source_messages"."turn_id"'));
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const work = await conversationWork(ctx, x.owner, x.dm.id);
  expect(work.turns[0]!.outputs).toEqual([expect.objectContaining({ id: sent.messageId })]);
  expect(probes(recorded.queries)).toHaveLength(1);
  recorded.queries.length = 0;
  const activity = await agentActivity(ctx, x.owner, x.agent.agentId);
  expect(activity.currentTurns[0]!.outputs).toEqual([
    expect.objectContaining({ id: sent.messageId }),
  ]);
  expect(probes(recorded.queries)).toHaveLength(1);
  expect(sourceReads(recorded.queries)).toHaveLength(1);
});

test("subscription delivery batches repeated event references", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "" });
  await x.alice.tasks.update(x.task.entityId, { title: "Changed" });
  const [item] = await x.items();
  const items = Array.from({ length: 4 }, (_, index) => ({ ...item!, id: `item-${index}` }));
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() => subscriptionEventBodies(recorded.db, items));
  expect(measured.result.size).toBe(4);
  expect(new Set(measured.result.values()).size).toBe(1);
  expect(measured.result.get("item-0")).toContain(`- task ${x.task.entityId}: Title changed`);
  expect(measured.statements).toBeLessThanOrEqual(3);
  expect(recorded.queries.length).toBeLessThanOrEqual(3);
});

test("reconciliation shares device occupancy and submits a batch per live turn", async () => {
  const x = await hostFixture(f);
  const sibling = await x.sibling("Other agent");
  const dm = await x.alice.createConversation({ kind: "agent_dm", agentIds: [sibling.agentId] });
  const first = await x.alice.sendMessage(x.dm.id, "First");
  const second = await x.alice.sendMessage(dm.id, "Second");
  const claimed = await x.claim();
  expect(claimed).toHaveLength(2);
  for (let index = 0; index < 3; index++) {
    await x.alice.sendMessage(x.dm.id, `More ${index}`, first.id);
    await x.alice.sendMessage(dm.id, `Other ${index}`, second.id);
  }
  const input = {
    busySessionIds: [],
    turns: claimed.map(({ turn }) => ({
      turnId: turn.id,
      attempt: turn.attempt,
      harnessCanSteer: true,
      awaitingRequestIds: [],
    })),
  };
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    recorded.db.transaction((tx) => reconcileHost(tx, x.identity, input, soon())),
  );
  expect(measured.result.inputs).toHaveLength(2);
  for (const delivered of measured.result.inputs) {
    expect(delivered.items).toHaveLength(3);
    const live = measured.result.turns.find(({ turn }) => turn.id === delivered.turnId)!;
    expect(live.items).toHaveLength(4);
    expect(
      live.items
        .filter((item) => item.steered)
        .map((item) => item.id)
        .sort(),
    ).toEqual(delivered.items.map((item) => item.id).sort());
  }
  const submissions = recorded.queries.filter(
    (query) => query.startsWith('update "agent_work_items"') && query.includes('"steered" ='),
  );
  expect(submissions).toHaveLength(2);
  const occupancy = recorded.queries.filter((query) =>
    query.startsWith('select "session_id" from "agent_turns"'),
  );
  expect(occupancy).toHaveLength(0);
  expect(measured.statements).toBeLessThanOrEqual(16);
  expect(recorded.queries.length).toBeLessThanOrEqual(14);
  const unchanged = recordQueries();
  const idle = await measureDatabaseWork(() =>
    unchanged.db.transaction((tx) => reconcileHost(tx, x.identity, input, soon())),
  );
  expect(idle.result).toEqual({ turns: measured.result.turns, inputs: [], nextAvailableAt: null });
  expect(idle.statements).toBeLessThanOrEqual(11);
  expect(unchanged.queries.length).toBeLessThanOrEqual(9);
});
