import type { Usage } from "@substrate/contracts/harness-runtime";

import { analyze, compareRuns } from "./analytics.ts";
import { expect, test } from "bun:test";

function run(repeatIndex: number, success: boolean, inputTokens: number | null = 100) {
  const cachedInputTokens = inputTokens === null ? undefined : inputTokens / 2;
  return {
    model: "model",
    scenario: "career",
    seed: 42,
    repeatIndex,
    success,
    calls: 1,
    errors: success ? 0 : 1,
    nativeCalls: 2,
    questions: 0,
    efficiency: 1,
    scores: { memory: success ? 1 : 0, initiative: null },
    checks: [
      { name: "remembers", dimension: "memory", pass: success },
      { name: "unused", pass: false, applicable: false },
    ],
    record: {
      turns: [
        {
          ms: 1500,
          usage: {
            inputTokens,
            outputTokens: 10,
            cachedInputTokens,
            cachedWriteTokens: 0,
            reasoningTokens: 3,
          },
          calls: [
            {
              tool: "search",
              ok: success,
              code: success ? undefined : "NOT_FOUND",
              bytes: 25,
              ms: 10,
            },
          ],
        },
      ],
    },
  };
}

test("analysis retains failures, dimension coverage, token spend and tool work", () => {
  const analysis = analyze([run(0, true), run(1, true), run(2, false)]);
  expect(analysis.summary.passRate).toBeCloseTo(2 / 3);
  expect(analysis.summary.pass3Estimate).toBeCloseTo((2 / 3) ** 3);
  expect(analysis.summary.reliability[0]).toMatchObject({
    observedPass3: 0,
    mixed: true,
    distinctRepeats: true,
  });
  expect(analysis.summary.tokens.perSuccess).toBe(165);
  expect(analysis.summary.tokens.input).toMatchObject({
    total: 300,
    perSuccess: 150,
    runCoverage: 1,
  });
  expect(analysis.summary.checks).toEqual({ applicable: 3, passed: 2 });
  expect(analysis.summary.dimensions.memory!.mean).toBeCloseTo(2 / 3);
  expect(analysis.summary.dimensions.initiative!.measured).toBe(0);
  expect(analysis.summary.latencySeconds.mean).toBe(1.5);
  expect(analysis.summary.tools[0]).toMatchObject({
    tool: "search",
    calls: 3,
    failed: 1,
    bytes: { total: 75 },
  });
  expect(analysis.summary.failureDetails[0]!.checks).toHaveLength(1);
});

test("cache rate is weighted by normalized input, while missing usage stays unknown", () => {
  const small = run(0, true, 100);
  const large = run(1, true, 900);
  large.record.turns[0]!.usage.cachedInputTokens = 90;
  const missing = run(2, false, null);
  const analysis = analyze([small, large, missing]);
  expect(analysis.summary.tokens.cacheReadRate).toMatchObject({
    weighted: 0.14,
    inputTokens: 1000,
    cachedTokens: 140,
    measuredAttempts: 2,
    attempts: 3,
  });
  expect(analysis.summary.tokens.input).toMatchObject({
    total: null,
    observedTotal: 1000,
    completeRuns: 2,
    perSuccess: null,
  });
  expect(analysis.summary.tokens.cachedWrite.total).toBe(0);
  expect(analysis.summary.tokens.reasoning.total).toBe(9);
});

test("comparisons use unique exact scenario/model/seed/repeat pairs, not population means", () => {
  const baseline = [run(0, false, 200), run(1, true, 100), { ...run(2, true), seed: 1 }];
  const candidate = [run(1, false, 400), run(0, true, 100), run(2, true)];
  const compared = compareRuns(baseline, candidate);
  expect(compared.matchedPairs).toBe(2);
  expect(compared.outcomes).toEqual({ improved: 1, regressed: 1, bothPassed: 0, bothFailed: 0 });
  expect(compared.excluded).toMatchObject({ baseline: 1, candidate: 1 });
  expect(compared.deltas.inputTokens.mean).toBe(100);
  const duplicates = compareRuns([run(0, true), run(0, false)], [run(0, true)]);
  expect(duplicates.matchedPairs).toBe(0);
  expect(duplicates.excluded.baselineDuplicateKeys).toHaveLength(1);
  const noIdentity = { ...run(0, true), seed: undefined };
  expect(compareRuns([noIdentity], [noIdentity]).excluded.baselineMissingIdentity).toBe(1);
});

test("recovery usage includes each invocation and does not hide missing attempts", () => {
  const attempts: (Usage | null)[] = [
    {
      model: "reported",
      inputTokens: 100,
      outputTokens: 10,
      cachedInputTokens: 50,
      modelUsage: [{ model: "reported", inputTokens: 900, cachedWriteTokens: 40 }],
    },
    { inputTokens: 200, outputTokens: 20, cachedInputTokens: 100 },
  ];
  const original = run(0, true);
  const recovered = {
    ...original,
    record: { turns: [{ ...original.record.turns[0]!, attemptUsages: attempts }] },
  };
  expect(analyze([recovered]).summary.tokens.input.total).toBe(300);
  expect(analyze([recovered]).summary.reportedModels).toEqual(["reported"]);
  expect(analyze([recovered]).summary.reportedModelUsage[0]).toMatchObject({
    model: "reported",
    inputTokens: { total: 900 },
    cachedWriteTokens: { total: 40 },
  });
  attempts.push(null);
  const result = analyze([recovered]).summary.tokens;
  expect(result.input.perSuccess).toBeNull();
  expect(result.input.measuredAttempts).toBe(2);
  expect(result.input.attempts).toBe(3);
  expect(result.cacheReadRate.coverage).toBeCloseTo(2 / 3);
});

test("analysis exposes UTC fixture days without treating them as live-clock timestamps", () => {
  const original = run(0, true);
  const anchored = {
    ...original,
    record: { ...original.record, fixtureAnchor: "2026-12-27T23:59:00.000Z" },
  };
  expect(analyze([anchored, original]).summary.fixtureDays).toEqual([
    { day: "2026-12-27", runs: 1 },
    { day: "unknown", runs: 1 },
  ]);
});

test("model labels cannot hide a changed harness or configured model identity", () => {
  const baseline = { ...run(0, true), harness: "claude", modelId: "configured-a" };
  const candidate = { ...baseline, modelId: "configured-b" };
  const analysis = analyze([baseline, candidate]);
  expect(analysis.byModel.map((entry) => entry.modelId)).toEqual(["configured-a", "configured-b"]);
  expect(analysis.byHarness[0]).toMatchObject({ harness: "claude", runs: 2 });
  expect(compareRuns([baseline], [candidate]).matchedPairs).toBe(0);
});
