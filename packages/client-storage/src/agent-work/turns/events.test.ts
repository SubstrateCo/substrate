import { openTestStore, turnRun } from "../test-support.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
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
