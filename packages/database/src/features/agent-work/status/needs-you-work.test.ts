import { agentTurns, agentWorkItems } from "../../../schema";
import { agentWorkFixture } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { needsAttentionTurns, uncertainItems } from "../../../testing/agent-work/attention";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, planNodes } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { readBaseline } from "../../../testing/read-baseline";
import { queryNeedsYou } from "./needs-you";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("an empty Needs you refresh checks all sources in one read", async () => {
  const agent = await ownedAgent(f);
  const recorded = recordQueries();
  expect(await queryNeedsYou(recorded.db, agent.identity)).toEqual({
    requests: [],
    turns: [],
    collaborations: [],
    items: [],
    routines: [],
    limits: [],
    refreshInMs: null,
  });
  expect(recorded.queries).toHaveLength(1);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  expect(planNodes(plan).length).toBeLessThan(100);
});

test("Needs you returns the failure to its owner and hides it after conversation access is lost", async () => {
  const { agent, alice } = await agentWorkFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "Work", private: true });
  await alice.addMembers(channel.id, ["bob@example.com"]);
  const [turn] = await needsAttentionTurns(f, agent, 1, new Date(), channel.id);
  const error = "The model provider needs you to sign in. Error code: native-auth-required.";
  await f.db
    .update(agentTurns)
    .set({ attentionReason: "failed", error })
    .where(eq(agentTurns.id, turn!.id));

  expect((await queryNeedsYou(f.db, agent.identity)).turns).toEqual([
    expect.objectContaining({ id: turn!.id, error }),
  ]);
  expect((await queryNeedsYou(f.db, { userId: "bob", organizationId: f.orgA })).turns).toEqual([]);
  expect((await queryNeedsYou(f.db, { userId: "alice", organizationId: f.orgB })).turns).toEqual(
    [],
  );

  await alice.leaveConversation(channel.id, "bob");
  expect((await queryNeedsYou(f.db, agent.identity)).turns).toEqual([
    expect.objectContaining({ id: turn!.id, error: null, place: null }),
  ]);
});

test("Needs you returns a bounded failure for work without a conversation", async () => {
  const agent = await ownedAgent(f);
  const [turn] = await needsAttentionTurns(f, agent, 1, new Date(), null);
  await f.db
    .update(agentTurns)
    .set({ attentionReason: "failed", error: "E".repeat(10_000) })
    .where(eq(agentTurns.id, turn!.id));
  const recorded = recordQueries();
  expect((await queryNeedsYou(recorded.db, agent.identity)).turns).toEqual([
    expect.objectContaining({ id: turn!.id, error: "E".repeat(1024) }),
  ]);
  expect(recorded.queries.length).toBeLessThanOrEqual(2);
});

test("Needs you bounds turn errors and does not transfer uncertain item bodies", async () => {
  const agent = await ownedAgent(f);
  const turns = await needsAttentionTurns(f, agent, 100, new Date(), null);
  const sessionId = turns[0]!.sessionId;
  await uncertainItems(f, agent, sessionId, null, { count: 100 });
  await f.db
    .update(agentTurns)
    .set({ error: "E".repeat(1024) })
    .where(eq(agentTurns.sessionId, sessionId));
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
  expect(large.result.turns.every((turn) => turn.error === "E".repeat(1024))).toBe(true);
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
  // The original metadata budget plus at most 1024 error characters for each of these 100 turns.
  expect(large.bytes).toBeLessThan(100_000 + 100 * 1024);
  expect(large.bytes).toBe(small.bytes);
});
