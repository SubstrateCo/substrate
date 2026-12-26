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
