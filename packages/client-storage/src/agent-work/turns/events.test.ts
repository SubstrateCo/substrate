import { AgentWorkStore } from "../store.ts";
import { openTestStore, turnRun } from "../test-support.ts";
import type { NewTurnEvent } from "./events.ts";
import type { NewTurnRun } from "./turn-runs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

let fixture: Awaited<ReturnType<typeof openTestStore>>;
beforeEach(async () => {
  fixture = await openTestStore();
});
afterEach(() => fixture.cleanup());

test.each([null, 0, 42])("turn attempts persist memory cursor %s", async (memoryCursor) => {
  const run = turnRun({ memoryCursor });
  const nextMemoryCursor = memoryCursor === null ? 0 : memoryCursor + 1;
  const { store } = fixture;
  await store.turnRuns.begin("org-1", run, 1);
  await store.turnRuns.begin("org-1", { ...run, envelope: "retried start" }, 2);
  await store.turnRuns.begin("org-1", { ...run, attempt: 2, memoryCursor: nextMemoryCursor }, 3);
  expect(
    (await store.turnRuns.forTurn("org-1", run.turnId)).map((row) => row.memoryCursor),
  ).toEqual([memoryCursor, nextMemoryCursor]);
  expect(await store.turnRuns.firstMemoryCursor("org-1", run.turnId)).toEqual({ memoryCursor });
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

test("reflection pages bound quiet attempts before loading text but keep useful and unfinished evidence", async () => {
  const { store } = fixture;
  const kept: string[] = [];
  for (let i = 0; i < 12; i++) {
    const run = turnRun({
      envelope: '<turn session="subscription" kind="unattended">quiet input</turn>',
    });
    await store.turnRuns.begin("org-1", run, i);
    await store.events.append(
      "org-1",
      run,
      [
        { kind: "text", data: { text: "x".repeat(10_000) } },
        { kind: "turn_finished", data: { status: "completed", outcome: null } },
      ],
      i,
    );
    if (i < 3) kept.push(run.turnId);
  }
  for (const kind of [
    "owner",
    "failed",
    "input",
    "note",
    "output",
    "tool",
    "unfinished",
  ] as const) {
    const run = turnRun({
      envelope:
        kind === "owner"
          ? '<turn session="dm" kind="interactive">owner input</turn>'
          : '<turn session="subscription" kind="unattended">useful input</turn>',
    });
    await store.turnRuns.begin("org-1", run, 20);
    const evidence = {
      owner: [],
      failed: [{ kind: "error", data: { code: "FAILED", message: "Keep failure." } }],
      input: [{ kind: "input_submitted", data: { inputId: "owner", text: "Keep correction." } }],
      note: [{ kind: "note", data: { text: "Keep note." } }],
      output: [
        {
          kind: "output",
          data: {
            kind: "record",
            entityType: "task",
            id: "task",
            createdAt: new Date(0).toISOString(),
          },
        },
      ],
      tool: [{ kind: "tool_completed", itemId: "tool", data: { status: "failed" } }],
      unfinished: [{ kind: "text", data: { text: "Unfinished work." } }],
    } satisfies Record<string, NewTurnEvent[]>;
    const finish: NewTurnEvent = {
      kind: "turn_finished",
      data: { status: "completed", outcome: null },
    };
    await store.events.append(
      "org-1",
      run,
      [...evidence[kind], ...(kind === "unfinished" ? [] : [finish])],
      20,
    );
    kept.push(run.turnId);
  }
  const through = await store.events.cursor("org-1", "agent-1");
  const found: string[] = [];
  let after = "0";
  for (;;) {
    const page = await store.events.forAgent("org-1", "agent-1", {
      after,
      through,
      limit: 2,
      reflection: { after: "0", quietTurns: 3 },
    });
    found.push(...page.events.map((event) => event.turnId));
    if (!page.nextCursor) break;
    after = page.nextCursor;
  }
  expect([...new Set(found)]).toEqual(kept);
  expect(
    (await store.events.forAgent("org-1", "agent-1", { through })).events.length,
  ).toBeGreaterThan(found.length);
});

test("unfinished evidence check respects the cursor, scope, and housekeeping", async () => {
  const { store } = fixture;
  const routine = turnRun({ envelope: '<turn session="routine" kind="unattended">routine</turn>' });
  const owner = turnRun({ envelope: '<turn session="dm" kind="interactive">owner</turn>' });
  const other = turnRun({ userAgentId: "other", envelope: owner.envelope });
  for (const run of [routine, owner, other]) {
    await store.turnRuns.begin("org-1", run, 1);
    await store.events.append("org-1", run, [{ kind: "text", data: { text: "work" } }], 1);
  }
  const through = await store.events.cursor("org-1", owner.userAgentId);
  expect(await store.events.hasUnfinishedEvidence("org-1", owner.userAgentId, "0", through)).toBe(
    true,
  );
  expect(await store.events.hasUnfinishedEvidence("org-1", owner.userAgentId, through, through)).toBe(
    false,
  );
  await store.events.append(
    "org-1",
    owner,
    [{ kind: "turn_finished", data: { status: "completed", outcome: null } }],
    2,
  );
  const finished = await store.events.cursor("org-1", owner.userAgentId);
  expect(await store.events.hasUnfinishedEvidence("org-1", owner.userAgentId, "0", through)).toBe(
    true,
  );
  expect(await store.events.hasUnfinishedEvidence("org-1", owner.userAgentId, "0", finished)).toBe(
    false,
  );
});

test("keeper history counts distinct local sessions, includes unfinished starts, and isolates agents and organizations", async () => {
  const { store } = fixture;
  const runs = Array.from({ length: 4 }, () =>
    turnRun({
      envelope: '<turn session="memory" kind="unattended">review</turn>',
    }),
  );
  for (const [i, run] of runs.entries()) await store.turnRuns.begin("org-1", run, i);
  await store.turnRuns.begin("org-1", { ...runs[3]!, attempt: 2 }, 5);
  await store.turnRuns.begin("org-2", turnRun({ envelope: runs[0]!.envelope }), 10);
  await store.turnRuns.begin(
    "org-1",
    turnRun({ userAgentId: "other", envelope: runs[0]!.envelope }),
    10,
  );
  await store.turnRuns.begin(
    "org-1",
    turnRun({
      envelope:
        '<turn session="subscription" kind="unattended"><item>session="memory"</item></turn>',
    }),
    10,
  );
  expect(await store.events.recentReflections("org-1", "agent-1")).toEqual([
    { turnId: runs[3]!.turnId, createdAt: 5 },
    { turnId: runs[2]!.turnId, createdAt: 2 },
    { turnId: runs[1]!.turnId, createdAt: 1 },
  ]);
});

test("late evidence does not claim an omitted completed attempt's opening was reviewed", async () => {
  const { store } = fixture;
  const run = turnRun({
    envelope: '<turn session="subscription" kind="unattended">original input</turn>',
  });
  await store.turnRuns.begin("org-1", run, 0);
  await store.events.append(
    "org-1",
    run,
    [
      {
        kind: "turn_finished",
        data: { status: "completed", outcome: "silent" },
      },
    ],
    1,
  );
  const after = await store.events.cursor("org-1", run.userAgentId);
  expect(
    (
      await store.events.forAgent("org-1", run.userAgentId, {
        through: after,
        reflection: { after: "0", quietTurns: 0 },
      })
    ).events,
  ).toEqual([]);
  await store.events.append("org-1", run, [{ kind: "note", data: { text: "LATE_EVIDENCE" } }], 2);
  const page = await store.events.forAgent("org-1", run.userAgentId, {
    after,
    reflection: { after, quietTurns: 3 },
  });
  expect(page.events).toEqual([
    expect.objectContaining({
      kind: "note",
      data: { text: "LATE_EVIDENCE" },
      openingReviewed: false,
    }),
  ]);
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
  const expectRetained = async (turnId: string, attempts = 1, events = 2) => {
    expect(await fixture.store.turnRuns.forTurn("org-1", turnId)).toHaveLength(attempts);
    expect(await fixture.store.events.list("org-1", turnId)).toHaveLength(events);
  };

  test.each([0, -1, 1.5, NaN, Infinity])(
    "rejects invalid prune batch %s without deleting turns",
    async (batchTurns) => {
      const old = await finishedTurn(120);
      await finishedTurn(1);
      await rejects(fixture.store.events.pruneFinished(cutoff, [], batchTurns), {
        name: "RangeError",
        message: "batchTurns must be a positive safe integer.",
      });
      await expectRetained(old.turnId);
    },
  );

  test("pruning keeps the last append per agent across reopen and scopes exclusions by organization", async () => {
    const { store } = fixture;
    const first = turnRun();
    await store.turnRuns.begin("org-1", first, 1);
    const second = await finishedTurn(120, { userAgentId: first.userAgentId });
    const end = {
      kind: "turn_finished" as const,
      data: { status: "completed" as const, outcome: null },
    };
    await store.events.append("org-1", first, [end], cutoff - 1);
    await store.turnRuns.begin("org-2", first, 1);
    await store.events.append("org-2", first, [end], 2);
    await store.turnRuns.begin("org-2", second, 1);
    await store.events.append("org-2", second, [end], 2);
    const newer = { ...first, turnId: crypto.randomUUID() };
    await store.turnRuns.begin("org-2", newer, 3);
    await store.events.append("org-2", newer, [end], 4);
    const before = await store.events.cursor("org-1", first.userAgentId);
    await store.events.pruneFinished(cutoff, []);
    const reopened = await AgentWorkStore.open(fixture.path);
    try {
      expect(await reopened.events.cursor("org-1", first.userAgentId)).toBe(before);
      expect(await reopened.events.list("org-1", second.turnId)).toHaveLength(2);
      expect(await reopened.events.list("org-2", first.turnId)).toEqual([]);
      expect(await reopened.events.list("org-2", second.turnId)).toEqual([]);
    } finally {
      reopened.close();
    }
  });

  test("deletes turns that ended more than 90 days ago, never unfinished or kept ones", async () => {
    const { store } = fixture;
    const old = await finishedTurn(91);
    const recent = await finishedTurn(89);
    const kept = await finishedTurn(120);
    const unfinished = await finishedTurn(150);
    await store.turnRuns.begin("org-1", { ...unfinished, attempt: 2 }, now - 150 * day);
    await finishedTurn(1);
    const result = await store.events.pruneFinished(cutoff, [
      { organizationId: "org-1", turnId: kept.turnId },
    ]);
    expect(result).toEqual({ deleted: 1, nextFinishedAt: now - 89 * day });
    expect(await exists(old.turnId)).toBe(false);
    for (const turn of [recent, kept]) await expectRetained(turn.turnId);
    await expectRetained(unfinished.turnId, 2);
  });

  test("deletes in bounded batches, keeps cursors, and a second run deletes nothing", async () => {
    const { store, measure } = fixture;
    for (let index = 0; index < 5; index++) await finishedTurn(100 + index);
    const lastAppended = await finishedTurn(101);
    // Another agent's turns: each agent's newest turn stays, so positions never go back.
    const other = await finishedTurn(95, { userAgentId: "other" });
    const newest = await finishedTurn(99, { userAgentId: "agent-1" });
    // The last append belongs to an older turn, not the newest start.
    await store.events.append(
      "org-1",
      lastAppended,
      [{ kind: "text", data: { text: "late append" } }],
      now,
    );
    const cursor = await store.events.cursor("org-1", "agent-1");
    const first = await measure(() => store.events.pruneFinished(cutoff, [], 2));
    expect(first.result.deleted).toBe(5);
    expect(first.statements.filter((statement) => statement === "begin")).toHaveLength(3);
    for (const turn of [newest, other]) await expectRetained(turn.turnId);
    await expectRetained(lastAppended.turnId, 1, 3);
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
    expect((await store.events.pruneFinished(cutoff, [])).deleted).toBe(2);
    for (const turn of [newest, lastAppended]) expect(await exists(turn.turnId)).toBe(false);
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
