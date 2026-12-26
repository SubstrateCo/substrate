import type { TurnEventData } from "@substrate/contracts/agent-work";

import { openTestStore, turnRun } from "../test-support.ts";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";

let fixture: Awaited<ReturnType<typeof openTestStore>>;
beforeEach(async () => {
  fixture = await openTestStore();
});
afterEach(() => fixture.cleanup());

const finished = (usage?: TurnEventData["turn_finished"]["usage"]) => ({
  kind: "turn_finished" as const,
  data: { status: "completed" as const, outcome: null, ...(usage && { usage }) },
});

test("usage includes finished attempts in a half-open millisecond range, scoped to the organization", async () => {
  const { store } = fixture;
  const first = turnRun();
  const second = { ...first, attempt: 2 };
  const other = turnRun({ userAgentId: "agent-2" });
  const unfinished = turnRun();
  for (const [org, run] of [
    ["org-1", first],
    ["org-1", second],
    ["org-1", other],
    ["org-1", unfinished],
    ["org-2", first],
  ] as const)
    await store.turnRuns.begin(org, run, 0);
  const usage = {
    model: "model-1",
    inputTokens: 123,
    outputTokens: 45,
    cachedInputTokens: 67,
    cachedWriteTokens: 8,
    reasoningTokens: 9,
    modelUsage: [{ model: "model-1", inputTokens: 123, outputTokens: 45 }],
  };
  await store.events.append("org-1", first, [finished(usage)], 1_000);
  await store.events.append("org-1", second, [finished()], 1_001);
  await store.events.append("org-1", other, [finished({ totalTokens: 10 })], 2_000);
  await store.events.append("org-1", unfinished, [{ kind: "usage", data: { usage } }], 1_500);
  await store.events.append("org-2", first, [finished({ totalTokens: 999 })], 1_000);

  expect(await store.events.usage("org-1", 1_000, 2_000)).toEqual([
    { createdAt: 1_000, userAgentId: first.userAgentId, harness: null, usage },
    { createdAt: 1_001, userAgentId: first.userAgentId, harness: null },
  ]);
  expect(await store.events.usage("org-1", 1_001, 1_001)).toEqual([]);
  expect(await store.events.usage("org-2", 1_000, 2_000)).toEqual([
    {
      createdAt: 1_000,
      userAgentId: first.userAgentId,
      harness: null,
      usage: { totalTokens: 999 },
    },
  ]);
});

test("usage counts an attempt once at its first finish, including across report windows", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.turnRuns.begin("org-1", run, 0);
  await store.events.append("org-1", run, [finished({ totalTokens: 10 })], 1_000);
  await store.events.append("org-1", run, [finished({ totalTokens: 10 })], 2_000);
  expect(await store.events.usage("org-1", 0, 3_000)).toEqual([
    { createdAt: 1_000, userAgentId: run.userAgentId, harness: null, usage: { totalTokens: 10 } },
  ]);
  expect(await store.events.usage("org-1", 2_000, 3_000)).toEqual([]);
});

test("minute polls reuse history despite transcript writes and read only the indexed tail", async () => {
  const { store, measure, path } = fixture;
  const run = turnRun();
  await store.turnRuns.begin("org-1", run, 0);
  await store.events.append("org-1", run, [finished({ totalTokens: 10 })], 1_000);
  // Already stored future timestamps must enter the report when its clock reaches them.
  const future = turnRun();
  await store.turnRuns.begin("org-1", future, 0);
  await store.events.append("org-1", future, [finished({ totalTokens: 20 })], 120_000);
  const initial = await store.events.usage("org-1", 0, 60_000);
  const same = await measure(() => store.events.usage("org-1", 0, 60_000));
  expect(same.result).toEqual(initial);
  expect(same.statements.filter((query) => /from "turn_events"/i.test(query))).toEqual([]);
  await store.events.append("org-1", run, [{ kind: "usage", data: { usage: {} } }], 60_001);
  await store.turnRuns.begin("org-2", run, 0);
  await store.events.append("org-2", run, [finished({ totalTokens: 999 })], 1_000);
  const afterWrites = await measure(() => store.events.usage("org-1", 0, 60_000));
  expect(afterWrites.result).toEqual(initial);
  expect(afterWrites.statements.filter((query) => /from "turn_events"/i.test(query))).toEqual([]);
  const next = await measure(() => store.events.usage("org-1", 0, 120_001));
  expect(next.result.map((row) => row.usage?.totalTokens)).toEqual([10, 20]);
  const queries = next.statements.filter((query) => /from "turn_events"/i.test(query));
  expect(queries).toHaveLength(1);
  const database = new Database(path, { readonly: true });
  try {
    // SAFETY: SQLite EXPLAIN QUERY PLAN always returns a text detail column.
    const plan = database
      .query(`EXPLAIN QUERY PLAN ${queries[0]}`)
      .all("org-1", 60_000, 120_001, "turn_finished") as Array<{ detail: string }>;
    expect(plan.map((row) => row.detail).join("\n")).toMatch(
      /USING INDEX turn_events_finished \(created_at>\? AND created_at<\?\)/,
    );
  } finally {
    database.close();
  }
});

test("fresh turns materialize only tail rows and unchanged polls reuse the same snapshot", async () => {
  const { store, measure } = fixture;
  const historical = Array.from({ length: 12 }, () => turnRun());
  for (const run of historical) {
    await store.nativeSessions.ensure("org-1", { ...run, harness: "claude" }, 0);
    await store.turnRuns.begin("org-1", run, 1);
    await store.events.append("org-1", run, [finished({ totalTokens: 10 })], 1_000);
  }
  const initial = await store.events.usage("org-1", 0, 60_000);
  const fresh = turnRun();
  const writes = await measure(async () => {
    await store.nativeSessions.ensure("org-1", { ...historical[0]!, harness: "claude" }, 59_999);
    await store.nativeSessions.ensure("org-1", { ...fresh, harness: "codex" }, 60_000);
    await store.turnRuns.begin("org-1", fresh, 60_000);
    await store.events.append("org-1", fresh, [finished({ totalTokens: 20 })], 60_000);
  });
  // Invalidation adds no SELECT to the existing write paths.
  expect(writes.statements.filter((query) => /^select /i.test(query))).toHaveLength(3);
  const next = await measure(() => store.events.usage("org-1", 0, 120_000));
  expect(next.result).toHaveLength(13);
  expect(next.result.at(-1)).toEqual({
    createdAt: 60_000,
    userAgentId: fresh.userAgentId,
    harness: "codex",
    usage: { totalTokens: 20 },
  });
  // Budget: one new report row, not twelve rehydrated historical rows plus the new one.
  const known = new Set(initial);
  expect(next.result.filter((row) => !known.has(row))).toHaveLength(1);
  expect(next.statements.filter((query) => /^select /i.test(query))).toHaveLength(1);
  const unchanged = await measure(() => store.events.usage("org-1", 0, 120_000));
  expect(unchanged.result).toBe(next.result);
  expect(unchanged.statements.filter((query) => /^select /i.test(query))).toHaveLength(0);
  const idle = await measure(() => store.events.usage("org-1", 0, 180_000));
  expect(idle.result).toBe(next.result);
  expect(idle.statements.filter((query) => /^select /i.test(query))).toHaveLength(1);
});

test("usage refreshes cached finishes for duplicate, backdated, and same-timestamp appends", async () => {
  const { store } = fixture;
  const first = turnRun();
  const second = turnRun();
  const backdated = turnRun();
  for (const run of [first, second, backdated]) await store.turnRuns.begin("org-1", run, 0);
  await store.events.append("org-1", first, [finished({ totalTokens: 10 })], 1_000);
  await store.events.usage("org-1", 0, 2_000);
  await store.events.append("org-1", first, [finished({ totalTokens: 999 })], 500);
  await store.events.append("org-1", second, [finished({ totalTokens: 20 })], 1_000);
  await store.events.append("org-1", backdated, [finished({ totalTokens: 30 })], 100);
  expect(
    (await store.events.usage("org-1", 0, 2_000)).map((row) => row.usage?.totalTokens),
  ).toEqual([30, 10, 20]);
});

test("usage windows follow clock reversal, bucket rollover, and organization switches", async () => {
  const { store } = fixture;
  const run = turnRun();
  for (const org of ["org-1", "org-2"]) await store.turnRuns.begin(org, run, 0);
  await store.events.append("org-1", run, [finished({ totalTokens: 10 })], 1_000);
  await store.events.append("org-2", run, [finished({ totalTokens: 20 })], 1_000);
  const expected = [
    { createdAt: 1_000, userAgentId: run.userAgentId, harness: null, usage: { totalTokens: 10 } },
  ];
  expect(await store.events.usage("org-1", 0, 2_000)).toEqual(expected);
  expect(await store.events.usage("org-1", 1_001, 3_000)).toEqual([]);
  expect(await store.events.usage("org-1", 0, 1_000)).toEqual([]);
  expect(await store.events.usage("org-1", 0, 1_001)).toEqual(expected);
  expect((await store.events.usage("org-2", 0, 1_001))[0]?.usage?.totalTokens).toBe(20);
  expect(await store.events.usage("org-1", 0, 2_000)).toEqual(expected);
});

test("usage forgets pruned history and changed attempt or session epochs", async () => {
  const { store } = fixture;
  const run = turnRun();
  const latest = turnRun();
  await store.nativeSessions.ensure("org-1", { ...run, harness: "claude" }, 0);
  await store.turnRuns.begin("org-1", run, 1);
  await store.turnRuns.begin("org-1", latest, 10);
  await store.events.append("org-1", run, [finished()], 2);
  await store.events.append("org-1", latest, [finished()], 11);
  expect((await store.events.usage("org-1", 0, 20))[0]?.harness).toBe("claude");
  await store.nativeSessions.rotate("org-1", run.sessionId, 12);
  expect((await store.events.usage("org-1", 0, 20))[0]?.harness).toBeNull();
  await store.turnRuns.begin("org-1", { ...run, epoch: 1 }, 13);
  expect((await store.events.usage("org-1", 0, 20))[0]?.harness).toBe("claude");
  expect((await store.events.pruneFinished(5, [])).deleted).toBe(1);
  expect(await store.events.usage("org-1", 0, 20)).toEqual([
    { createdAt: 11, userAgentId: latest.userAgentId, harness: null },
  ]);
});

test("a later-created session still refreshes a backdated finish of a future-dated run", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.turnRuns.begin("org-1", run, 100);
  await store.events.append("org-1", run, [finished()], 1);
  expect(await store.events.usage("org-1", 0, 10)).toEqual([
    { createdAt: 1, userAgentId: run.userAgentId, harness: null },
  ]);
  await store.nativeSessions.ensure("org-1", { ...run, harness: "claude" }, 100);
  expect(await store.events.usage("org-1", 0, 10)).toEqual([
    { createdAt: 1, userAgentId: run.userAgentId, harness: "claude" },
  ]);
});

test("usage reads the existing finished-event time index in one transaction", async () => {
  const { store, measure, path } = fixture;
  const { statements } = await measure(() => store.events.usage("org-1", 1_000, 2_000));
  expect(statements).toHaveLength(3);
  const query = statements.find((statement) => /^select /i.test(statement))!;
  const database = new Database(path, { readonly: true });
  try {
    // SAFETY: SQLite EXPLAIN QUERY PLAN always returns a text detail column.
    const plan = database
      .query(`EXPLAIN QUERY PLAN ${query}`)
      .all("org-1", 1_000, 2_000, "turn_finished") as Array<{ detail: string }>;
    expect(plan.map((row) => row.detail).join("\n")).toMatch(
      /USING INDEX turn_events_finished \(created_at>\? AND created_at<\?\)/,
    );
  } finally {
    database.close();
  }
});

test("usage labels only matching session epochs and agents, never a replacement harness", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.nativeSessions.ensure("org-1", { ...run, harness: "claude" }, 0);
  await store.turnRuns.begin("org-1", run, 1);
  await store.events.append("org-1", run, [finished()], 2);
  expect(await store.events.usage("org-1", 0, 10)).toEqual([
    { createdAt: 2, userAgentId: run.userAgentId, harness: "claude" },
  ]);

  await store.nativeSessions.ensure("org-1", { ...run, harness: "codex" }, 3);
  const current = turnRun({ sessionId: run.sessionId, epoch: 1 });
  const otherAgent = turnRun({ sessionId: run.sessionId, epoch: 1, userAgentId: "agent-2" });
  for (const attempt of [current, otherAgent]) {
    await store.turnRuns.begin("org-1", attempt, 4);
    await store.events.append("org-1", attempt, [finished()], 5);
  }
  expect(await store.events.usage("org-1", 0, 10)).toEqual([
    { createdAt: 2, userAgentId: run.userAgentId, harness: null },
    { createdAt: 5, userAgentId: current.userAgentId, harness: "codex" },
    { createdAt: 5, userAgentId: otherAgent.userAgentId, harness: null },
  ]);
});

test("usage prefers the attempt's recorded harness before and after an epoch switch", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.nativeSessions.ensure("org-1", { ...run, harness: "codex" }, 0);
  await store.turnRuns.begin("org-1", run, 1);
  await store.events.append(
    "org-1",
    run,
    [{ kind: "turn_finished", data: { ...finished().data, harness: "claude" } }],
    2,
  );
  const expected = [{ createdAt: 2, userAgentId: run.userAgentId, harness: "claude" }];
  expect(await store.events.usage("org-1", 0, 10)).toEqual(expected);
  await store.nativeSessions.ensure("org-1", { ...run, harness: "antigravity" }, 3);
  expect(await store.events.usage("org-1", 0, 10)).toEqual(expected);
});

test("usage does not take a harness from another organization or a later-created session", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.nativeSessions.ensure("org-2", { ...run, harness: "claude" }, 0);
  await store.turnRuns.begin("org-1", run, 1);
  await store.events.append("org-1", run, [finished()], 2);
  expect(await store.events.usage("org-1", 0, 10)).toEqual([
    { createdAt: 2, userAgentId: run.userAgentId, harness: null },
  ]);
  await store.nativeSessions.ensure("org-1", { ...run, harness: "codex" }, 3);
  expect(await store.events.usage("org-1", 0, 10)).toEqual([
    { createdAt: 2, userAgentId: run.userAgentId, harness: null },
  ]);
});
