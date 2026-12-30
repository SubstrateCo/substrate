import type { AgentMetric } from "@substrate/agent-host";

import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import { createMemoryMetrics, memoryMetricsIntervalMs } from "./memory-metrics.ts";
import { expect, test } from "bun:test";

function fixture() {
  const writes: { event: string; fields: Parameters<DiagnosticLog>[1] }[] = [];
  let tick = () => {};
  let interval = 0;
  let cancelled = false;
  const metrics = createMemoryMetrics({
    log: (event, fields) => writes.push({ event, fields }),
    every(callback, milliseconds) {
      tick = callback;
      interval = milliseconds;
      return () => {
        cancelled = true;
      };
    },
  });
  return { metrics, writes, tick: () => tick(), interval, cancelled: () => cancelled };
}

const turn: AgentMetric = {
  kind: "turn",
  workload: "memory",
  failed: false,
  applied: 2,
  totalTokens: 100,
  inputTokens: 60,
  cachedInputTokens: null,
  outputTokens: 40,
  reasoningTokens: null,
};

test("aggregates turns with separate known usage counts and no inferred uncached usage", () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.metrics.record(turn);
  expect(f.writes).toEqual([]);
  expect(f.interval).toBe(memoryMetricsIntervalMs);
  f.tick();
  expect(f.writes).toEqual([
    {
      event: "agent-turn-memory-aggregate",
      fields: {
        version: 1,
        samples: 10,
        failedSamples: 0,
        succeededSamples: 10,
        applied: 20,
        appliedSamples: 10,
        totalTokens: 1000,
        totalTokensSamples: 10,
        inputTokens: 600,
        inputTokensSamples: 10,
        cachedInputTokensSamples: 0,
        outputTokens: 400,
        outputTokensSamples: 10,
        reasoningTokensSamples: 0,
      },
    },
  ]);
  f.tick();
  expect(f.writes).toHaveLength(1);
});

test("rare failures and sparse usage do not block a workload batch or expose sparse totals", () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.metrics.record(turn);
  f.metrics.record({ ...turn, failed: true, cachedInputTokens: 20 });
  f.metrics.record({ ...turn, workload: "handoff" });
  f.tick();
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]?.fields).toMatchObject({
    samples: 11,
    failedSamples: 1,
    succeededSamples: 10,
    totalTokens: 1100,
    totalTokensSamples: 11,
    cachedInputTokensSamples: 1,
  });
  expect(f.writes[0]?.fields).not.toHaveProperty("cachedInputTokens");
  f.tick();
  expect(f.writes).toHaveLength(1);
});

test("fixed categories batch separately and ignore untrusted fields and invalid values", () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) {
    const review = {
      kind: "reviewSubmitted" as const,
      reason: "owner" as const,
      secret: "private",
    };
    f.metrics.record(review);
    f.metrics.record({ kind: "cooldown" });
    f.metrics.record({ kind: "handoffAvoided" });
    f.metrics.record({
      kind: "evidence",
      considered: 3,
      retained: 2,
      removedChars: -1,
      transcriptChars: NaN,
      memoryChars: Infinity,
    });
    f.metrics.record({
      ...turn,
      workload: "routine",
      totalTokens: -1,
      inputTokens: NaN,
      outputTokens: Infinity,
      applied: 1.5,
    });
  }
  const invalidReview = { kind: "reviewSubmitted" as const, reason: "owner" as const };
  Reflect.set(invalidReview, "reason", "private-id");
  f.metrics.record(invalidReview);
  const invalidTurn = { ...turn };
  Reflect.set(invalidTurn, "workload", "private-id");
  f.metrics.record(invalidTurn);
  f.tick();
  expect(f.writes.map((write) => write.event)).toEqual([
    "agent-review-owner-aggregate",
    "agent-cooldown-aggregate",
    "agent-handoff-avoided-aggregate",
    "agent-evidence-aggregate",
    "agent-turn-routine-aggregate",
  ]);
  expect(f.writes[3]?.fields).toEqual({
    version: 1,
    samples: 10,
    considered: 30,
    consideredSamples: 10,
    retained: 20,
    retainedSamples: 10,
    removedCharsSamples: 0,
    transcriptCharsSamples: 0,
    memoryCharsSamples: 0,
  });
  expect(f.writes[4]?.fields).toEqual({
    version: 1,
    samples: 10,
    failedSamples: 0,
    succeededSamples: 10,
    appliedSamples: 0,
    totalTokensSamples: 0,
    inputTokensSamples: 0,
    cachedInputTokensSamples: 0,
    outputTokensSamples: 0,
    reasoningTokensSamples: 0,
  });
  expect(JSON.stringify(f.writes)).not.toContain("private");
});

test("automation admission batches do not count as completed turns", () => {
  const f = fixture();
  for (let i = 0; i < 10; i++)
    f.metrics.record({
      kind: "automation",
      routineInputs: 2,
      overdueRoutineInputs: 1,
      subscriptionInputs: 3,
      subscriptionEvents: 4,
      batchedSubscriptionInputs: 2,
    });
  f.metrics.record(turn);
  f.tick();
  expect(f.writes).toEqual([
    {
      event: "agent-automation-aggregate",
      fields: {
        version: 1,
        samples: 10,
        routineInputs: 20,
        routineInputsSamples: 10,
        overdueRoutineInputs: 10,
        overdueRoutineInputsSamples: 10,
        subscriptionInputs: 30,
        subscriptionInputsSamples: 10,
        subscriptionEvents: 40,
        subscriptionEventsSamples: 10,
        batchedSubscriptionInputs: 20,
        batchedSubscriptionInputsSamples: 10,
      },
    },
  ]);
});

test("retirement discards pending data and ignores late samples and callbacks", () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.metrics.record(turn);
  f.metrics.close();
  expect(f.cancelled()).toBe(true);
  for (let i = 0; i < 10; i++) f.metrics.record(turn);
  f.tick();
  expect(f.writes).toEqual([]);
});
