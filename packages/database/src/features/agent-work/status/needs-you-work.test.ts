import { agentTurns, agentWorkItems } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { needsAttentionTurns, uncertainItems } from "../../../testing/agent-work/attention";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { readBaseline } from "../../../testing/read-baseline";
import { queryNeedsYou } from "./needs-you";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("Needs you does not transfer unused turn errors or uncertain item bodies", async () => {
  const agent = await ownedAgent(f);
  const turns = await needsAttentionTurns(f, agent, 100, new Date(), null);
  const sessionId = turns[0]!.sessionId;
  await uncertainItems(f, agent, sessionId, null, { count: 100 });
  const read = async () => {
    const recorded = recordQueries();
    const result = await queryNeedsYou(recorded.db, agent.identity);
    let bytes = 0;
    // Replay the exact reads to measure their decoded JSON result size, not wire traffic.
    for (const [index, query] of recorded.queries.entries()) {
      // SAFETY: These parameters were recorded with this exact Drizzle read query.
      const rows = await f.db.$client.unsafe(query, recorded.parameters[index] as never[]);
      bytes += Buffer.byteLength(JSON.stringify(rows));
    }
    return { result, bytes, statements: recorded.queries.length };
  };
  const small = await read();
  await f.db
    .update(agentTurns)
    .set({ error: "E".repeat(10_000) })
    .where(eq(agentTurns.sessionId, sessionId));
  await f.db
    .update(agentWorkItems)
    .set({ body: "B".repeat(20_000), reason: "R".repeat(10_000) })
    .where(eq(agentWorkItems.sessionId, sessionId));
  const large = await read();
  expect(large.result).toEqual(small.result);
  expect(new Set(large.result.turns.map((turn) => turn.id))).toEqual(
    new Set(turns.map((turn) => turn.id)),
  );
  expect(large.result.items).toHaveLength(100);
  expect(large.result.items.every((item) => item.userAgentId === agent.agentId)).toBe(true);
  await readBaseline(
    "needs you, 100 turns and 100 large items",
    () => queryNeedsYou(f.db, agent.identity),
    large.result,
  );
  console.log(
    JSON.stringify({
      needsYouRead: {
        smallBytes: small.bytes,
        largeBytes: large.bytes,
        statements: large.statements,
      },
    }),
  );
  // Work, requests and uncertain input, plus routines and held replies for the global dock.
  expect(large.statements).toBeLessThanOrEqual(small.statements);
  expect(large.bytes).toBeLessThan(100_000);
  expect(large.bytes).toBe(small.bytes);
});
