import { sessionKeys } from "@substrate/contracts/agent-work";

import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { agentTurns } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { hostFixture, soon } from "../../testing/agent-work/host";
import { recordQueries } from "../../testing/queries";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { insertTurn } from "../../testing/agent-work/turns";
import { reconcileHost } from "./host/claims/reconcile";
import { agentActivity } from "./owner/views";
import { subscriptionEventBodies } from "./subscriptions/events/delivery";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("idle reconciliation has a bounded statement budget", async () => {
  const x = await hostFixture(f);
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    recorded.db.transaction((tx) =>
      reconcileHost(tx, x.identity, { busySessionIds: [], turns: [] }, soon()),
    ),
  );
  expect(measured.result).toEqual({ turns: [], inputs: [] });
  // Baseline: 8 executed statements, 6 recorded domain queries.
  expect(measured.statements).toBeLessThanOrEqual(7);
  expect(recorded.queries.length).toBeLessThanOrEqual(5);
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
  // Baseline: 21 executed statements, 19 recorded domain queries.
  expect(measured.statements).toBeLessThanOrEqual(16);
  expect(recorded.queries.length).toBeLessThanOrEqual(14);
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
  // Baseline: 26 statements; separate current/history hydration plus all-agent status.
  expect(measured.statements).toBeLessThanOrEqual(17);
  expect(recorded.queries.length).toBeLessThanOrEqual(17);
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
  const occupancy = recorded.queries.filter((query) =>
    query.startsWith('select "session_id" from "agent_turns"'),
  );
  expect(occupancy).toHaveLength(1);
  expect(measured.statements).toBeLessThanOrEqual(26);
  expect(recorded.queries.length).toBeLessThanOrEqual(24);
  const unchanged = recordQueries();
  const idle = await measureDatabaseWork(() =>
    unchanged.db.transaction((tx) => reconcileHost(tx, x.identity, input, soon())),
  );
  expect(idle.result).toEqual({ turns: measured.result.turns, inputs: [] });
  expect(idle.statements).toBeLessThanOrEqual(20);
  expect(unchanged.queries.length).toBeLessThanOrEqual(18);
});
