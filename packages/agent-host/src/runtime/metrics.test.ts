import { recordMetric, type AgentMetric } from "./metrics.ts";
import { runtimeFixture } from "./test-support.ts";
import { expect, test } from "bun:test";

test("records one unattended outcome with usage and excludes interactive turns", async () => {
  const samples: AgentMetric[] = [];
  const f = await runtimeFixture({ recordAgentMetric: (sample) => samples.push(sample) });
  try {
    await f.runtime.start();
    const routineId = crypto.randomUUID();
    const session = f.control.session("routine", routineId);
    const item = f.control.item(session.id, {
      source: "routine",
      routineId,
      revision: 1,
      scheduledAt: new Date(f.now()).toISOString(),
    });
    const turn = f.control.queueTurn({ session, items: [item] });
    await f.hint();
    expect(samples.filter((sample) => sample.kind === "automation")).toEqual([
      {
        kind: "automation",
        routineInputs: 1,
        overdueRoutineInputs: 0,
        subscriptionInputs: 0,
        subscriptionEvents: 0,
        batchedSubscriptionInputs: 0,
      },
    ]);
    await f.emit(turn.turn.id, {
      type: "usage.updated",
      usage: { totalTokens: 90, inputTokens: 70, cachedInputTokens: 40, outputTokens: 20 },
    });
    await f.emit(turn.turn.id, {
      type: "turn.completed",
      result: { status: "completed", usage: { totalTokens: 100, inputTokens: 80 } },
    });
    expect(samples.filter((sample) => sample.kind === "turn")).toEqual([
      {
        kind: "turn",
        workload: "routine",
        failed: false,
        applied: null,
        totalTokens: 100,
        inputTokens: 80,
        cachedInputTokens: 40,
        outputTokens: 20,
        reasoningTokens: null,
      },
    ]);
    expect(f.finished(turn.turn.id)?.usage).toEqual({ totalTokens: 100, inputTokens: 80 });
    const owner = await f.message();
    await f.completeWithReply(owner.turnId);
    expect(samples.filter((sample) => sample.kind === "turn")).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test("metric callback failures do not interrupt agent work", async () => {
  let calls = 0;
  const recordAgentMetric = () => {
    calls++;
    throw new Error("monitor unavailable");
  };
  recordMetric({ recordAgentMetric }, { kind: "cooldown" });
  const f = await runtimeFixture({ recordAgentMetric });
  try {
    await f.runtime.start();
    const routineId = crypto.randomUUID();
    const session = f.control.session("routine", routineId);
    const item = f.control.item(session.id, {
      source: "routine",
      routineId,
      revision: 1,
      scheduledAt: new Date(f.now()).toISOString(),
    });
    const turn = f.control.queueTurn({ session, items: [item] });
    await f.hint();
    await f.emit(turn.turn.id, { type: "turn.completed", result: { status: "completed" } });
    expect(f.finished(turn.turn.id)?.status).toBe("completed");
    expect(calls).toBe(3);
  } finally {
    await f.close();
  }
});

test("records a failed unattended attempt when its worker exits", async () => {
  const samples: AgentMetric[] = [];
  const f = await runtimeFixture({ recordAgentMetric: (sample) => samples.push(sample) });
  try {
    await f.runtime.start();
    const routineId = crypto.randomUUID();
    const session = f.control.session("routine", routineId);
    const item = f.control.item(session.id, {
      source: "routine",
      routineId,
      revision: 1,
      scheduledAt: new Date(f.now()).toISOString(),
    });
    const turn = f.control.queueTurn({ session, items: [item] });
    await f.hint();
    await f.emit(turn.turn.id, { type: "session.closed", reason: "worker_exited" });
    expect(samples.filter((sample) => sample.kind === "turn")).toEqual([
      expect.objectContaining({ kind: "turn", workload: "routine", failed: true }),
    ]);
  } finally {
    await f.close();
  }
});

test("records zero applied for an implicitly committed empty review", async () => {
  const samples: AgentMetric[] = [];
  const f = await runtimeFixture({ recordAgentMetric: (sample) => samples.push(sample) });
  try {
    await f.runtime.start();
    await f.completeWithReply((await f.message()).turnId);
    await f.advance(15 * 60_000);
    await f.tick();
    const review = [...f.control.turns.values()].find((turn) => turn.session.kind === "memory")!;
    await f.emit(review.turn.id, { type: "turn.completed", result: { status: "completed" } });
    expect(samples.filter((sample) => sample.kind === "turn")).toEqual([
      expect.objectContaining({ workload: "memory", failed: false, applied: 0 }),
    ]);
  } finally {
    await f.close();
  }
});
