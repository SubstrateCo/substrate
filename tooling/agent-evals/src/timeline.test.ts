import { createTimeline, type TraceEvent } from "./timeline.ts";
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

test("timeline retains ordered metadata and collapses only adjacent text in one invocation", () => {
  const events: TraceEvent[] = [];
  const turn = { timeline: events };
  const timeline = createTimeline(turn);
  timeline.event("text", { invocationIndex: 0 });
  timeline.event("text", { invocationIndex: 0 });
  timeline.event("item.started", { invocationIndex: 0, itemId: "item" });
  timeline.event("text", { invocationIndex: 0 });
  timeline.event("text", { invocationIndex: 1 });
  timeline.event("request.opened", { invocationIndex: 1, requestId: "request" });
  expect(turn.timeline.map(({ atMs: _atMs, ...event }) => event)).toEqual([
    { kind: "text", invocationIndex: 0 },
    { kind: "item.started", invocationIndex: 0, itemId: "item" },
    { kind: "text", invocationIndex: 0 },
    { kind: "text", invocationIndex: 1 },
    { kind: "request.opened", invocationIndex: 1, requestId: "request" },
  ]);
  expect(
    turn.timeline.every((event, index, events) => event.atMs >= (events[index - 1]?.atMs ?? 0)),
  ).toBe(true);
});

// Keep filesystem mocks in a child so other suites retain their real filesystem.
function diskTimeline(isolated: string, docker: boolean, regular = true, links = 1) {
  const result = spawnSync(
    process.execPath,
    [
      "--eval",
      `
        import fs from "node:fs";
        import { syncBuiltinESMExports } from "node:module";
        process.env.EVALS_ISOLATED = ${JSON.stringify(isolated)};
        process.env.EVALS_HARNESS = "harness";
        process.env.EVALS_MODEL_ID = "model";
        const operations = [];
        const lines = [];
        const filesystem = {
          constants: { O_RDONLY: 1, O_DIRECTORY: 2, O_NOFOLLOW: 4, O_WRONLY: 8,
            O_APPEND: 16, O_CREAT: 32, O_NONBLOCK: 64 },
          existsSync: () => ${docker},
          openSync: (path, flags, mode) => {
            operations.push({ path, flags, mode });
            return operations.length;
          },
          fstatSync: () => ({ isFile: () => ${regular}, nlink: ${links} }),
          writeSync: (_, line) => lines.push(JSON.parse(line)),
          closeSync: () => {},
        };
        Object.assign(fs, filesystem);
        syncBuiltinESMExports();
        const { createTimeline } = await import(${JSON.stringify(import.meta.resolve("./timeline.ts"))});
        const turn = {
          turnId: "turn", session: "interactive",
          sessionId: "session-actual-id", startedAtMs: 1800000000123,
        };
        const timeline = createTimeline(turn);
        let error;
        try {
          timeline.event("text", { invocationIndex: 0, text: "private", payload: "private" });
          timeline.event("text", { invocationIndex: 0 });
          timeline.event("request.opened", { invocationIndex: 1, requestId: "request" });
        } catch (failure) { error = failure.message; }
        console.log(JSON.stringify({ operations, lines, events: turn.timeline, error }));
      `,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        EVALS_ISOLATED: isolated,
        EVALS_HARNESS: "harness",
        EVALS_MODEL_ID: "model",
      },
    },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

test("timeline writes correlated metadata immediately with append and no-follow safeguards", () => {
  const result = diskTimeline("1", true);
  expect(result.lines).toEqual([
    {
      kind: "text",
      atMs: expect.any(Number),
      invocationIndex: 0,
      turnId: "turn",
      session: "interactive",
      sessionId: "session-actual-id",
      startedAtMs: 1800000000123,
      seq: 1,
      harness: "harness",
      modelId: "model",
    },
    {
      kind: "request.opened",
      atMs: expect.any(Number),
      invocationIndex: 1,
      requestId: "request",
      turnId: "turn",
      session: "interactive",
      sessionId: "session-actual-id",
      startedAtMs: 1800000000123,
      seq: 2,
      harness: "harness",
      modelId: "model",
    },
  ]);
  expect(result.operations.slice(0, 2)).toEqual([
    { path: "/out", flags: 7 },
    { path: "/proc/self/fd/1/timeline.jsonl", flags: 124, mode: 0o600 },
  ]);
  expect(JSON.stringify(result.events)).not.toContain("private");
});

test("timeline never opens diagnostic output outside an isolated Docker worker", () => {
  for (const [isolated, docker] of [
    ["0", true],
    ["1", false],
  ] as const) {
    const result = diskTimeline(isolated, docker);
    expect(result.operations).toEqual([]);
    expect(result.events).toHaveLength(2);
  }
});

test("timeline refuses non-regular and multiply-linked diagnostic files", () => {
  for (const [regular, links] of [
    [false, 1],
    [true, 2],
  ] as const) {
    const result = diskTimeline("1", true, regular, links);
    expect(result.lines).toEqual([]);
    expect(result.error).toContain("regular");
  }
});
