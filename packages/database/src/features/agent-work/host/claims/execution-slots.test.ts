import { userAgents } from "../../../../core/actors/user-agents.schema";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { insertTurn, routineTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { runWorkflow } from "../../workflow";
import { availableAgentSlots, availableAgentSlotsOfEffect } from "./execution-slots";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("slot loading skips occupancy reads for missing agents and all reads for an empty batch", async () => {
  const { db, queries } = recordQueries();
  expect(await runWorkflow(availableAgentSlotsOfEffect(db, []))).toEqual(
    new Map<string, number[]>(),
  );
  expect(queries).toHaveLength(0);

  const missingId = crypto.randomUUID();
  expect(await availableAgentSlots(db, missingId)).toEqual([]);
  expect(queries).toHaveLength(1);
  expect(queries[0]).toContain('from "user_agents"');

  queries.length = 0;
  expect(await runWorkflow(availableAgentSlotsOfEffect(db, [missingId]))).toEqual(
    new Map<string, number[]>(),
  );
  expect(queries).toHaveLength(1);
  expect(queries[0]).toContain('from "user_agents"');
});

test("batch and singleton slot loading preserve each agent's occupancy and limit", async () => {
  const limited = await ownedAgent(f);
  const unlimited = await ownedAgent(f, "alice", "Unlimited");
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 2 })
    .where(eq(userAgents.id, limited.agentId));
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: null })
    .where(eq(userAgents.id, unlimited.agentId));
  await insertTurn(f.db, limited, routineTurn(null));
  await insertTurn(f.db, unlimited, routineTurn(null));
  await insertTurn(f.db, unlimited, routineTurn(null));
  const missingId = crypto.randomUUID();
  const { db, queries } = recordQueries();
  const slots = await runWorkflow(
    availableAgentSlotsOfEffect(db, [limited.agentId, unlimited.agentId, missingId]),
  );
  expect(slots.get(limited.agentId)).toEqual([1]);
  expect(slots.get(unlimited.agentId)).toEqual([2, 3, 4]);
  expect(slots.has(missingId)).toBe(false);
  expect(queries).toHaveLength(2);

  queries.length = 0;
  expect(await availableAgentSlots(db, limited.agentId)).toEqual([1]);
  expect(await availableAgentSlots(db, unlimited.agentId)).toEqual([2, 3, 4]);
  expect(queries).toHaveLength(4);
});
