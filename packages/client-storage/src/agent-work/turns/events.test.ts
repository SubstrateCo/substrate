import { AgentWorkStore } from "../store.ts";
import { openTestStore, turnRun } from "../test-support.ts";
import type { NewTurnRun } from "./turn-runs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

let fixture: Awaited<ReturnType<typeof openTestStore>>;
beforeEach(async () => {
  fixture = await openTestStore();
});
afterEach(() => fixture.cleanup());

test("turn attempts persist the cursor used to build their memory block", async () => {
  const run = { ...turnRun(), memoryCursor: 42 };
  const { store } = fixture;
  await store.turnRuns.begin("org-1", run, 1);
  await store.turnRuns.begin("org-1", { ...run, envelope: "retried start" }, 2);
  await store.turnRuns.begin("org-1", { ...run, attempt: 2 }, 3);
  expect(
    (await store.turnRuns.forTurn("org-1", run.turnId)).map((row) => row.memoryCursor),
  ).toEqual([42, 42]);
  expect(await store.turnRuns.firstMemoryCursor("org-1", run.turnId)).toEqual({ memoryCursor: 42 });
  expect(await store.turnRuns.firstMemoryCursor("org-2", run.turnId)).toBeUndefined();
  expect(await store.turnRuns.forTurn("org-2", run.turnId)).toEqual([]);
});

test("agent transcript cursors page across sessions and isolate agents and organizations", async () => {
  const { store } = fixture;
  const first = turnRun();
  const second = turnRun();
  const other = { ...turnRun(), userAgentId: "other" };
  for (const [org, run] of [
    ["org-1", first],
    ["org-1", second],
    ["org-1", other],
    ["org-2", first],
  ] as const) {
    await store.turnRuns.begin(org, run, 0);
    await store.events.append(org, run, [{ kind: "text", data: { text: run.turnId } }], 1);
  }
  const through = await store.events.cursor("org-1", first.userAgentId);
  const page = await store.events.forAgent("org-1", first.userAgentId, { through, limit: 1 });
  expect(page.events.map((event) => event.turnId)).toEqual([first.turnId]);
  const next = await store.events.forAgent("org-1", first.userAgentId, {
    after: page.nextCursor!,
    through,
  });
  expect(next.events.map((event) => event.turnId)).toEqual([second.turnId]);
  await store.events.append("org-1", first, [{ kind: "text", data: { text: "later" } }], 1);
  expect(
    (await store.events.forAgent("org-1", first.userAgentId, { after: next.nextCursor!, through }))
      .events,
  ).toEqual([]);
  expect(
    (await store.events.forAgent("org-1", first.userAgentId, { after: through })).events.map(
      (event) => event.data,
    ),
  ).toEqual([{ text: "later" }]);
  expect(
    (await store.turnRuns.forAgent("org-1", first.userAgentId)).map((row) => row.turnId).sort(),
  ).toEqual([first.turnId, second.turnId].sort());
});

test("an agent's transcript cursor is read once, then follows appends without a statement", async () => {
  const { store, measure } = fixture;
  const mine = turnRun();
  const other = { ...turnRun(), userAgentId: "other" };
  await store.turnRuns.begin("org-1", mine, 0);
  await store.turnRuns.begin("org-1", other, 0);
  const empty = await measure(() => store.events.cursor("org-1", mine.userAgentId));
  expect(empty.result).toBe("0");
  expect(empty.statements.length).toBeGreaterThan(0);
  await store.events.append("org-1", mine, [{ kind: "text", data: { text: "a" } }], 1);
  const newest = async () =>
    (await store.events.forAgent("org-1", mine.userAgentId)).events.at(-1)!.cursor;
  const first = await measure(() => store.events.cursor("org-1", mine.userAgentId));
  expect(first).toEqual({ result: await newest(), statements: [] });

  await store.events.append("org-1", other, [{ kind: "text", data: { text: "b" } }], 2);
  const unmoved = await measure(() => store.events.cursor("org-1", mine.userAgentId));
  expect(unmoved).toEqual({ result: first.result, statements: [] });

  await store.events.append(
    "org-1",
    mine,
    [
      { kind: "text", data: { text: "c" } },
      { kind: "text", data: { text: "d" } },
    ],
    3,
  );
  const moved = await measure(() => store.events.cursor("org-1", mine.userAgentId));
  expect(moved).toEqual({ result: await newest(), statements: [] });
  const reopened = await AgentWorkStore.open(fixture.path);
  try {
    for (const agent of [mine.userAgentId, other.userAgentId])
      expect(await reopened.events.cursor("org-1", agent)).toBe(
        await store.events.cursor("org-1", agent),
      );
  } finally {
    reopened.close();
  }
});

test("an append after the turn's first runs four statements and keeps the event count", async () => {
  const { store, measure } = fixture;
  const run = turnRun();
  await store.turnRuns.begin("org-1", run, 0);
  await store.events.append("org-1", run, [{ kind: "text", data: { text: "a" } }], 1);
  const { statements } = await measure(() =>
    store.events.append("org-1", run, [{ kind: "text", data: { text: "b" } }], 2),
  );
  // BEGIN, the count update, the insert and COMMIT: the next number is known.
  expect(statements).toHaveLength(4);
  expect((await store.turnRuns.forTurn("org-1", run.turnId))[0]!.eventCount).toBe(2);
  expect((await store.events.list("org-1", run.turnId)).map((event) => event.seq)).toEqual([1, 2]);
});

test("an agent's turn ends in a cursor range come with their attempt's opening tag only", async () => {
  const { store } = fixture;
  const run = { ...turnRun(), envelope: '<turn session="dm" kind="interactive">long body</turn>' };
  const other = { ...turnRun(), userAgentId: "other" };
  await store.turnRuns.begin("org-1", run, 0);
  await store.turnRuns.begin("org-1", other, 0);
  const after = await store.events.cursor("org-1", run.userAgentId);
  const finished = {
    kind: "turn_finished" as const,
    data: { status: "completed" as const, outcome: null },
  };
  await store.events.append("org-1", run, [{ kind: "text", data: { text: "x" } }, finished], 5);
  await store.events.append("org-1", other, [finished], 6);
  const through = await store.events.cursor("org-1", run.userAgentId);
  expect(await store.events.finishedForAgent("org-1", run.userAgentId, { after, through })).toEqual(
    [
      {
        turnId: run.turnId,
        attempt: 1,
        createdAt: 5,
        opening: '<turn session="dm" kind="interactive">',
        status: "completed",
        outcome: null,
        work: false,
      },
    ],
  );
  expect(
    await store.events.finishedForAgent("org-1", run.userAgentId, { after: through, through }),
  ).toEqual([]);
});

test("reflection work flags use structured events in the unreviewed attempt, with no transcript bodies", async () => {
  const { store, measure } = fixture;
  const first = turnRun();
  const second = { ...first, attempt: 2 };
  const other = { ...turnRun(), userAgentId: "other" };
  for (const [org, run] of [
    ["org-1", first],
    ["org-1", second],
    ["org-1", other],
    ["org-2", second],
  ] as const)
    await store.turnRuns.begin(org, run, 0);
  const output = {
    kind: "output" as const,
    data: {
      kind: "record" as const,
      entityType: "task" as const,
      id: "task",
      createdAt: new Date(1).toISOString(),
    },
  };
  await store.events.append("org-1", first, [output], 1);
  const after = await store.events.cursor("org-1", first.userAgentId);
  await store.events.append("org-1", other, [output], 2);
  await store.events.append("org-2", second, [output], 2);
  const end = {
    kind: "turn_finished" as const,
    data: { status: "completed" as const, outcome: null },
  };
  await store.events.append(
    "org-1",
    second,
    [{ kind: "text", data: { text: "request error output" } }, end],
    3,
  );
  const through = await store.events.cursor("org-1", first.userAgentId);
  const checked = await measure(() =>
    store.events.finishedForAgent("org-1", first.userAgentId, { after, through }),
  );
  expect(checked.statements).toHaveLength(3);
  expect(checked.result).toEqual([expect.objectContaining({ attempt: 2, work: false })]);
  await store.events.append(
    "org-1",
    second,
    [{ kind: "request", data: { requestId: "request", kind: "question" } }, end],
    4,
  );
  const latest = await store.events.cursor("org-1", first.userAgentId);
  expect(
    (
      await store.events.finishedForAgent("org-1", first.userAgentId, {
        after: through,
        through: latest,
      })
    ).map((row) => row.work),
  ).toEqual([true]);
  expect(
    (await store.events.finishedForAgent("org-1", first.userAgentId, { after, through })).map(
      (row) => row.work,
    ),
  ).toEqual([false]);
});

test("a failed append leaves the turn's numbering gapless", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.turnRuns.begin("org-1", run, 0);
  await store.events.append("org-1", run, [{ kind: "text", data: { text: "a" } }], 1);
  // An event whose data cannot be stored fails inside the transaction, after the numbering.
  // SAFETY: a bigint is not JSON, which is the failure this test needs.
  await rejects(
    store.events.append(
      "org-1",
      run,
      [
        { kind: "text", data: { text: "b" } },
        { kind: "text", data: { text: 1n as never } },
      ],
      2,
    ),
  );
  await store.events.append("org-1", run, [{ kind: "text", data: { text: "c" } }], 3);
  expect((await store.events.list("org-1", run.turnId)).map((event) => event.seq)).toEqual([1, 2]);
  expect((await store.turnRuns.forTurn("org-1", run.turnId))[0]!.eventCount).toBe(2);
});

describe("retention", () => {
  const day = 24 * 60 * 60_000;
  const now = 200 * day;
  const cutoff = now - 90 * day;
  async function finishedTurn(daysAgo: number, overrides: Partial<NewTurnRun> = {}) {
    const run = { ...turnRun(), ...overrides };
    const at = now - daysAgo * day;
    await fixture.store.turnRuns.begin("org-1", run, at);
    await fixture.store.events.append(
      "org-1",
      run,
      [
        { kind: "text", data: { text: "step" } },
        { kind: "turn_finished", data: { status: "completed", outcome: null } },
      ],
      at,
    );
    return run;
  }
  const exists = async (turnId: string) =>
    (await fixture.store.turnRuns.forTurn("org-1", turnId)).length > 0 ||
    (await fixture.store.events.list("org-1", turnId)).length > 0;

  test("deletes turns that ended more than 90 days ago, never unfinished or kept ones", async () => {
    const { store } = fixture;
    const old = await finishedTurn(91);
    const recent = await finishedTurn(89);
    const kept = await finishedTurn(120);
    const unfinished = await finishedTurn(150);
    await store.turnRuns.begin("org-1", { ...unfinished, attempt: 2 }, now - 150 * day);
    await finishedTurn(1);
    const result = await store.events.pruneFinished(cutoff, [kept.turnId]);
    expect(result).toEqual({ deleted: 1, nextFinishedAt: now - 89 * day });
    expect(await exists(old.turnId)).toBe(false);
    for (const turn of [recent, kept, unfinished]) expect(await exists(turn.turnId)).toBe(true);
  });

  test("deletes in bounded batches, keeps cursors, and a second run deletes nothing", async () => {
    const { store, measure } = fixture;
    for (let index = 0; index < 5; index++) await finishedTurn(100 + index);
    // Another agent's turns: each agent's newest turn stays, so positions never go back.
    const other = await finishedTurn(95, { userAgentId: "other" });
    const newest = await finishedTurn(99, { userAgentId: "agent-1" });
    const cursor = await store.events.cursor("org-1", "agent-1");
    const first = await measure(() => store.events.pruneFinished(cutoff, [], 2));
    expect(first.result.deleted).toBe(5);
    expect(first.statements.filter((statement) => statement === "begin")).toHaveLength(3);
    expect(await exists(newest.turnId)).toBe(true);
    expect(await exists(other.turnId)).toBe(true);
    expect(await store.events.cursor("org-1", "agent-1")).toBe(cursor);
    const reopened = await AgentWorkStore.open(fixture.path);
    try {
      expect(await reopened.events.cursor("org-1", "agent-1")).toBe(cursor);
    } finally {
      reopened.close();
    }
    const second = await measure(() => store.events.pruneFinished(cutoff, []));
    expect(second.result.deleted).toBe(0);
    expect(second.statements.filter((statement) => /^delete/i.test(statement.trim()))).toEqual([]);
    expect(second.statements.filter((statement) => /^\s*select/i.test(statement))).toHaveLength(2);
    // A newer turn takes over as the agent's newest; the kept one can go now.
    const appended = await finishedTurn(0);
    expect(Number(await store.events.cursor("org-1", "agent-1"))).toBeGreaterThan(Number(cursor));
    expect((await store.events.list("org-1", appended.turnId)).map((event) => event.seq)).toEqual([
      1, 2,
    ]);
    expect((await store.events.pruneFinished(cutoff, [])).deleted).toBe(1);
    expect(await exists(newest.turnId)).toBe(false);
  });
});

test("events are numbered without gaps across the attempts of a turn", async () => {
  const { store } = fixture;
  const first = turnRun();
  await store.turnRuns.begin("org-1", first, 0);
  await store.events.append("org-1", first, [{ kind: "text", data: { text: "a" } }], 1);
  await store.turnRuns.begin("org-1", { ...first, attempt: 2 }, 2);
  await store.events.append(
    "org-1",
    { turnId: first.turnId, attempt: 2 },
    [
      { kind: "text", data: { text: "b" } },
      { kind: "text", data: { text: "c" } },
    ],
    3,
  );
  const events = await store.events.list("org-1", first.turnId);
  expect(events.map((event) => [event.seq, event.attempt])).toEqual([
    [1, 1],
    [2, 2],
    [3, 2],
  ]);
  expect(
    (await store.turnRuns.forTurn("org-1", first.turnId)).map((row) => row.eventCount),
  ).toEqual([1, 2]);
});

test("events need an attempt that ran in the same organization", async () => {
  const { store } = fixture;
  const run = turnRun();
  await rejects(store.events.append("org-1", run, [{ kind: "note", data: { text: "x" } }], 0));
  await store.turnRuns.begin("org-1", run, 0);
  await rejects(store.events.append("org-2", run, [{ kind: "note", data: { text: "x" } }], 0));
  await store.events.append("org-1", run, [{ kind: "note", data: { text: "x" } }], 0);
  expect(await store.events.list("org-2", run.turnId)).toEqual([]);
  expect(await store.turnRuns.forTurn("org-2", run.turnId)).toEqual([]);
});

test("a tool call of the attempt without its completion is unfinished", async () => {
  const { store } = fixture;
  const run = turnRun();
  await store.turnRuns.begin("org-1", run, 0);
  const started = (itemId: string, title: string, hostTool = false) => ({
    kind: "tool_started" as const,
    itemId,
    data: { itemType: "tool", title, hostTool },
  });
  const unfinished = (attempt = run.attempt) =>
    store.events.unfinishedTools("org-1", { ...run, attempt });
  await store.events.append("org-1", run, [started("a", "ls"), started("b", "Reply", true)], 0);
  expect(await unfinished()).toEqual({ titles: ["ls", "Reply"], replayable: false });
  await store.events.append(
    "org-1",
    run,
    [{ kind: "tool_completed", itemId: "a", data: { status: "completed" } }],
    1,
  );
  expect(await unfinished()).toEqual({ titles: ["Reply"], replayable: true });
  await store.turnRuns.begin("org-1", { ...run, attempt: 2 }, 2);
  expect(await unfinished(2)).toEqual({ titles: [], replayable: true });
});
