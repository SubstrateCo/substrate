import { sessionKeys } from "@substrate/contracts/agent-work";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { registerDevice } from "../../core/devices/repository";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { agentTurns, agentWorkItems, userAgents } from "../../schema";
import { hostFixture, soon } from "../../testing/agent-work/host";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { insertTurn, threadTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { reconcileHost } from "./host/claims/reconcile";
import { createHostRepository } from "./host/repository";
import { agentActivity, conversationWork } from "./owner/views";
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
  // Baseline: 7 executed statements in a write transaction (BEGIN, lease sweep, adoption, live
  // turns, claim, device turns, COMMIT).
  expect(measured.statements).toBe(1);
  expect(recorded.queries).toHaveLength(1);
  expect(recorded.queries[0]!.toLowerCase()).not.toContain("update");
});

test("a probed reconciliation still claims, adopts, sweeps and returns leased work", async () => {
  const claims = await hostFixture(f);
  await claims.alice.sendMessage(claims.dm.id, "Start");
  const claimed = await createHostRepository(f.db, claims.identity).reconcile(idleInput);
  expect(claimed.result.turns).toHaveLength(1);
  const again = await createHostRepository(f.db, claims.identity).reconcile(idleInput);
  expect(again.result.turns.map(({ turn }) => turn.id)).toEqual(
    claimed.result.turns.map(({ turn }) => turn.id),
  );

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
  // Baseline: 21 executed statements, 19 recorded domain queries. Then 16 and 14, with reads of
  // the agent's limit, its slots, the device's slots and the live turn ids.
  expect(measured.statements).toBeLessThanOrEqual(12);
  expect(recorded.queries.length).toBeLessThanOrEqual(10);
});

test("wake, memory review and subscription review checks do not scan an agent's history", async () => {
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
  // Other agents' work makes the history a small part of the table, as in production.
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
  const agent = seed!.userAgentId;
  const org = seed!.organizationId;
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const checks = [
    sql`SELECT id FROM agent_work_items WHERE user_agent_id = ${agent} AND source = 'self_wake'
      AND source_ref->>'setInTurnId' = ${crypto.randomUUID()} LIMIT 1`,
    sql`SELECT id FROM agent_work_items WHERE organization_id = ${org} AND user_agent_id = ${agent}
      AND source = 'reflect'`,
    sql`SELECT 1 FROM agent_work_items WHERE organization_id = ${org} AND user_agent_id = ${agent}
      AND source = 'subscription_review' AND created_at >= ${since.toISOString()}::timestamptz`,
  ];
  for (const check of checks) {
    const [row] = await f.db.execute<{ "QUERY PLAN": [{ Plan: ExplainNode }] }>(
      sql`EXPLAIN (ANALYZE, FORMAT JSON) ${check}`,
    );
    // Baseline: each read all 5,001 rows of the agent (or the table) and removed them by filter.
    expect(visitedRows(row!["QUERY PLAN"][0].Plan)).toBeLessThan(10);
  }
});

interface ExplainNode {
  "Actual Rows": number;
  "Actual Loops": number;
  "Rows Removed by Filter"?: number;
  "Rows Removed by Index Recheck"?: number;
  Plans?: ExplainNode[];
}

function visitedRows(node: ExplainNode): number {
  const own =
    (node["Actual Rows"] +
      (node["Rows Removed by Filter"] ?? 0) +
      (node["Rows Removed by Index Recheck"] ?? 0)) *
    node["Actual Loops"];
  return Math.max(own, ...(node.Plans ?? []).map(visitedRows));
}

test("an existing agent session is read once, and a new one is written once", async () => {
  const x = await hostFixture(f);
  const input = { key: sessionKeys.routine(crypto.randomUUID()), kind: "routine" as const };
  const created = await measureDatabaseWork(() => x.session(input));
  const again = await measureDatabaseWork(() => x.session(input));
  expect(again.result).toEqual(created.result);
  expect(created.statements).toBe(2);
  // Baseline: 2, an insert that found the row and a read.
  expect(again.statements).toBe(1);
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
  // The conversation's presence hint comes from the turn's read with its session: no statement.
  const presence: RealtimeHint = {
    audience: realtimeKeys.conversation(x.dm.id),
    domain: "messaging",
    scope: "agent-presence",
    conversationId: x.dm.id,
  };
  expect(started.result.hints).toContainEqual(presence);
  // BEGIN, the device turn with its session, the submitted items, the guarded update, the hints'
  // outbox row and COMMIT. Baseline: 7, with a second read of the submitted items for a routine.
  expect(started.statements).toBe(6);
  const report = (input: { activity?: string; state?: "waiting" | "running" }) =>
    measureDatabaseWork(() => host.progress(turnId, { attempt: 1, consumedItemIds: [], ...input }));
  const reading = await report({ activity: "Reading" });
  expect(reading.result.result).toEqual({ status: "running" });
  expect((await report({ state: "waiting" })).result.result).toEqual({ status: "waiting" });
  expect((await report({ state: "running" })).result.result).toEqual({ status: "running" });
  expect(statusReads()).toBe(0);
  // BEGIN, the guarded update, the hint's outbox row and COMMIT. Baseline: 6, with a status
  // read after the update; then 5, with a read of the device's turn before it.
  expect(reading.statements).toBe(4);
  expect(reading.result.hints).toEqual([
    expect.objectContaining({ domain: "agent-work", scope: "activity" }),
  ]);
  // The same activity again renews the lease and sends no hint.
  const same = await report({ activity: "Reading" });
  expect(same.result.hints).toEqual([]);
  expect(same.statements).toBe(3);
  const stale = await host.progress(turnId, { attempt: 2, consumedItemIds: [] });
  expect(stale.result).toEqual({ status: "running" });
  const finished = await measureDatabaseWork(() =>
    host.finish(turnId, {
      attempt: 1,
      status: "completed",
      outcome: null,
      error: null,
      attentionReason: null,
      interruption: null,
      consumedItemIds: [],
      stillQueuedItemIds: [],
      usage: null,
    }),
  );
  expect(finished.result.result).toMatchObject({ status: "completed" });
  expect(finished.result.hints).toContainEqual(presence);
  // BEGIN, the turn with its session, its items, the turn update, the item update, the passive
  // items, the session update, the hint's outbox row and COMMIT. Baseline: 10, with a separate
  // session read.
  expect(finished.statements).toBe(9);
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
  // The owner check reads the agent's settings, not its instructions. Baseline: the whole row.
  expect(recorded.queries.filter((query) => query.includes('"instructions"'))).toEqual([]);
  // Baseline: 26 statements; separate current/history hydration plus all-agent status.
  expect(measured.statements).toBeLessThanOrEqual(17);
  expect(recorded.queries.length).toBeLessThanOrEqual(17);
});

test("owner views check each conversation's visibility and read turn sources once", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  const spec = threadTurn(x.dm.id, root.id);
  const sent = await x.call("reply", { requestId: crypto.randomUUID(), body: "Done" }, spec);
  const probes = (queries: string[]) =>
    queries.filter((query) => query.startsWith('select "id" from "messaging_conversations"'));
  const sourceReads = (queries: string[]) =>
    queries.filter((query) => query.includes('from "agent_turn_source_messages"'));
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const work = await conversationWork(ctx, x.owner, x.dm.id);
  expect(work.turns[0]!.outputs).toEqual([expect.objectContaining({ id: sent.messageId })]);
  // Baseline: 3, the opened conversation, the session's place and the reply's conversation.
  expect(probes(recorded.queries)).toHaveLength(1);
  recorded.queries.length = 0;
  const activity = await agentActivity(ctx, x.owner, x.agent.agentId);
  expect(activity.currentTurns[0]!.outputs).toEqual([
    expect.objectContaining({ id: sent.messageId }),
  ]);
  // Baseline: 2 probes, the session's place and the reply's conversation; 2 source reads.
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
  // Baseline: 9 statements for the same four event references.
  expect(measured.statements).toBeLessThanOrEqual(3);
  expect(recorded.queries.length).toBeLessThanOrEqual(3);
});

test("reconciliation shares device occupancy and submits a batch per live turn", async () => {
  const x = await hostFixture(f);
  const sibling = await x.sibling("Other agent");
  const dm = await x.alice.createConversation({ kind: "agent_dm", agentIds: [sibling.agentId] });
  await x.alice.sendMessage(x.dm.id, "First");
  await x.alice.sendMessage(dm.id, "Second");
  const claimed = await x.claim();
  expect(claimed).toHaveLength(2);
  for (let index = 0; index < 3; index++) {
    await x.alice.sendMessage(x.dm.id, `More ${index}`);
    await x.alice.sendMessage(dm.id, `Other ${index}`);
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
  // The claim's read of the owner's live turns gives the device's occupancy too.
  const occupancy = recorded.queries.filter((query) =>
    query.startsWith('select "session_id" from "agent_turns"'),
  );
  expect(occupancy).toHaveLength(0);
  // Baseline: 26 statements, 24 recorded; each turn read its turn, items, slots and rotation.
  // Then 21 and 19, with separate reads of the device's occupancy and of the live turn ids; then
  // 18 and 16, with reads of the agents' limits and live slots.
  expect(measured.statements).toBeLessThanOrEqual(16);
  expect(recorded.queries.length).toBeLessThanOrEqual(14);
  const unchanged = recordQueries();
  const idle = await measureDatabaseWork(() =>
    unchanged.db.transaction((tx) => reconcileHost(tx, x.identity, input, soon())),
  );
  expect(idle.result).toEqual({ turns: measured.result.turns, inputs: [], nextAvailableAt: null });
  // Baseline: 20 statements, 18 recorded. Then 15 and 13, then 13 and 11.
  expect(idle.statements).toBeLessThanOrEqual(11);
  expect(unchanged.queries.length).toBeLessThanOrEqual(9);
});
