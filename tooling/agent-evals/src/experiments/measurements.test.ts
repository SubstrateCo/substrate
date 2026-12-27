import { grade } from "../report.ts";
import type { RunRecord } from "../runner.ts";
import { analyze, compareRuns } from "./analytics.ts";
import { openExperimentDatabase } from "./database.ts";
import { readMeasurements, writeMeasurements } from "./measurements.ts";
import { expect, test } from "bun:test";

function database() {
  const db = openExperimentDatabase(":memory:");
  db.run(`INSERT INTO experiments
    (label, fingerprint, kind, repeat_count, seed, amnesia, concurrency, max_trials, created_at)
    VALUES ('fixture', 'source', 'tools', 1, 7, 0, 1, 20, 0);
    INSERT INTO trials (id, experiment, scenario, model, harness, model_id, repeat_index, seed)
    VALUES (1, 'fixture', 'one', 'sonnet', 'claude', 'sonnet', 0, 7);
    INSERT INTO attempts (id, trial_id, owner, pid, host, heartbeat, started_at, state, out)
    VALUES ('a', 1, 'owner', 1, 'host', 0, 0, 'running', ''),
      ('b', 1, 'owner', 1, 'host', 0, 0, 'running', '');`);
  return db;
}

test("relational measurements retain analytics across retries, repeats and evolution scores", () => {
  const db = database();
  try {
    const identity = { scenario: "career", model: "model", seed: 42, repeatIndex: 0 };
    const result = {
      ...identity,
      success: false,
      error: "Stopped early",
      calls: 2,
      errors: 1,
      nativeCalls: 3,
      questions: 1,
      efficiency: 0.5,
      selfWrites: 1,
      overall: 50,
      seconds: 12,
      scores: { learning: 0.5, memory: null },
      checks: [
        { name: "learns", pass: false, dimension: "learning", detail: "Missing revision" },
        { name: "skipped", pass: false, applicable: false },
        { name: "remembers", pass: true, dimension: "recall" },
      ],
      record: {
        fixtureAnchor: "2026-12-27T23:59:00.000Z",
        error: "Full error",
        turns: [
          {
            ms: 1500,
            usage: { inputTokens: 999 },
            attemptUsages: [
              {
                inputTokens: 100,
                outputTokens: 10,
                cachedInputTokens: 50,
                cachedWriteTokens: 0,
                reasoningTokens: 2,
              },
              null,
              { inputTokens: 200, outputTokens: 20, cachedInputTokens: 10 },
            ],
            calls: [
              {
                tool: "remember",
                ok: false,
                code: "APPROVAL_PENDING",
                approved: true,
                bytes: 20,
                ms: 3,
              },
              {
                tool: "search",
                ok: false,
                code: "NOT_FOUND",
                message: "Missing",
                bytes: 40,
                ms: 4,
              },
            ],
            nativeItems: [
              { itemId: "skill", type: "tool", title: "Use skill · memory", status: "in_progress" },
            ],
            nativeUpdates: [{ itemId: "skill", status: "completed" }],
            text: "Do not persist raw trace text",
          },
          { calls: [], nativeItems: [], attemptUsages: [] },
          { ms: 500, calls: [], usage: { inputTokens: 0, cachedInputTokens: 0 } },
        ],
      },
    };
    db.transaction(() => writeMeasurements(db, "a", result))();
    const read = { ...readMeasurements(db, "a"), ...identity };
    const repeated = { ...result, success: true, repeatIndex: 1 };
    db.transaction(() => writeMeasurements(db, "b", repeated))();
    const readRepeated = { ...readMeasurements(db, "b"), ...identity, repeatIndex: 1 };
    expect(analyze([read, readRepeated])).toEqual(analyze([result, repeated]));
    expect(compareRuns([read], [readRepeated])).toEqual(compareRuns([result], [repeated]));
    expect(readMeasurements(db, "a")).not.toHaveProperty("scenario");
    expect(
      db
        .query(`SELECT COUNT(*) AS count, SUM(input_tokens) AS input
      FROM measurement_usages`)
        .get(),
    ).toEqual({ count: 8, input: 600 });
    expect(
      db.query("SELECT skill, status FROM measurement_skills WHERE attempt_id = 'a'").all(),
    ).toEqual([{ skill: "memory", status: "completed" }]);
    expect(
      db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%JSON%'").all(),
    ).toEqual([]);
  } finally {
    db.close();
  }
});

test("graded reports retain recovery totals and per-model context through relational measurements", () => {
  const db = database();
  try {
    const record: RunRecord = {
      scenario: "recovery",
      model: "configured",
      fixtureAnchor: "2026-12-27T00:00:00.000Z",
      replies: [],
      questions: [],
      memory: [],
      handoffs: [],
      error: "Stopped\nFull failure",
      turns: [
        {
          envelope: "raw input",
          status: "completed",
          text: "raw output",
          ms: 1500.5,
          calls: [],
          nativeItems: [],
          nativeFailed: [],
          permissionPrompts: [],
          usage: { inputTokens: 300, outputTokens: 30 },
          attemptUsages: [
            {
              inputTokens: 100,
              outputTokens: 10,
              totalTokens: 110,
              contextUsed: 90,
              contextWindow: 200000,
              model: "observed",
              modelUsage: [
                { model: "observed", inputTokens: 80, outputTokens: 8, totalTokens: 88 },
                { model: "helper", inputTokens: 20, outputTokens: 2 },
              ],
            },
            undefined,
            { inputTokens: 200, outputTokens: 20, modelUsage: [] },
          ],
        },
      ],
    };
    const result = grade(
      { id: "recovery", apps: [], budget: 1, steps: [], check: async () => [] },
      record,
      [{ name: "outcome", pass: false, detail: "Stopped before saving" }],
    );
    db.transaction(() => writeMeasurements(db, "a", result))();
    const read = { ...readMeasurements(db, "a"), scenario: result.scenario, model: result.model };
    expect(analyze([read])).toEqual(analyze([result]));
    expect(
      db
        .query(`SELECT SUM(input_tokens) AS input, SUM(output_tokens) AS output,
      COUNT(*) AS invocations FROM measurement_usages`)
        .get(),
    ).toEqual({ input: 300, output: 30, invocations: 3 });
    expect(
      db
        .query(`SELECT model, input_tokens, total_tokens FROM measurement_model_usages
      ORDER BY position`)
        .all(),
    ).toEqual([
      { model: "observed", input_tokens: 80, total_tokens: 88 },
      { model: "helper", input_tokens: 20, total_tokens: null },
    ]);
    expect(read).toMatchObject({
      inputTokens: null,
      outputTokens: null,
      record: {
        turns: [
          {
            attemptUsages: [
              { contextUsed: 90, contextWindow: 200000 },
              { inputTokens: null },
              { modelUsage: [] },
            ],
          },
        ],
      },
    });
    expect(() =>
      db
        .query(`INSERT INTO measurement_usages
      (attempt_id, turn_position, invocation_index, has_model_usage)
      VALUES ('a', 0, 99, 0)`)
        .run(),
    ).toThrow();
  } finally {
    db.close();
  }
});

test("failed measurement writes roll back with their owning attempt transaction", () => {
  const db = database();
  try {
    expect(() =>
      db.transaction(() => {
        writeMeasurements(db, "a", { success: true, record: { turns: [] } });
        throw new Error("checkpoint failed");
      })(),
    ).toThrow("checkpoint failed");
    expect(db.query("SELECT COUNT(*) AS count FROM measurement_results").get()).toEqual({
      count: 0,
    });
    expect(() => writeMeasurements(db, "missing", { success: true })).toThrow();
    expect(() => writeMeasurements(db, "a", { success: true, calls: -1 })).toThrow();
    expect(() => readMeasurements(db, "a")).toThrow("No measurements");
  } finally {
    db.close();
  }
});

test("granular measurements associate tools, skills and ordered events with the right invocation", () => {
  const db = database();
  try {
    const turn = {
      startedAtMs: 1000,
      turnId: "turn-1",
      sessionId: "session-1",
      session: "main",
      step: "check-memory",
      stepIndex: 2,
      day: 1,
      epoch: 0,
      attempt: 2,
      model: "observed-label",
      modelId: "provider/model",
      harness: "codex",
      status: "completed",
      attemptUsages: [{ inputTokens: 10, modelId: "provider/model" }, undefined],
      calls: [
        {
          tool: "remember",
          ok: false,
          approved: true,
          code: "APPROVAL_PENDING",
          proposalId: "proposal-1",
          startedAtMs: 1010,
          invocationIndex: 1,
          turnId: "turn-1",
          sessionId: "session-1",
        },
      ],
      nativeItems: [
        {
          itemId: "skill-1",
          type: "tool",
          title: "Use skill · memory",
          startedAtMs: 1005,
          invocationIndex: 0,
        },
      ],
      timeline: [
        { kind: "item", atMs: 1005, itemId: "skill-1", invocationIndex: 0 },
        { kind: "request", atMs: 1010, requestId: "proposal-1", invocationIndex: 1 },
        { kind: "completed", atMs: 1010, invocationIndex: 1 },
      ],
    };
    db.transaction(() =>
      writeMeasurements(db, "a", {
        success: true,
        record: { model: "observed", modelId: "provider/model", harness: "codex", turns: [turn] },
      }),
    )();
    expect(readMeasurements(db, "a")).toMatchObject({
      record: {
        model: "observed",
        modelId: "provider/model",
        harness: "codex",
        turns: [
          {
            ...turn,
            attemptUsages: [{ inputTokens: 10, modelId: "provider/model" }, { inputTokens: null }],
          },
        ],
      },
    });
    expect(
      db
        .query(`SELECT s.skill, s.invocation_index, e.position
      FROM measurement_skills s JOIN measurement_events e
      ON e.attempt_id = s.attempt_id AND e.turn_position = s.turn_position
        AND e.item_id = s.item_id AND e.invocation_index = s.invocation_index`)
        .all(),
    ).toEqual([{ skill: "memory", invocation_index: 0, position: 0 }]);
    expect(() =>
      db
        .query(`INSERT INTO measurement_events
      (attempt_id, turn_position, position, kind, at_ms, item_id, request_id, invocation_index)
      VALUES ('a', 0, 3, 'request', 1011, NULL, NULL, 99)`)
        .run(),
    ).toThrow();
    db.run("DELETE FROM attempts WHERE id = 'a'");
    expect(db.query("SELECT COUNT(*) AS count FROM measurement_events").get()).toEqual({
      count: 0,
    });
  } finally {
    db.close();
  }
});
