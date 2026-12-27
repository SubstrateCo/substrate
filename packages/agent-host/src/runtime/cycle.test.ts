import { createRuntimeCycle } from "./cycle.ts";
import { deferred } from "./test-support.ts";
import { createRuntimeWork, runtimeCall } from "./work.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";

test("a synchronous hint during admission waits for the active cycle", async () => {
  const work = createRuntimeWork(() => {});
  const release = deferred<void>();
  let runs = 0;
  const cycle = createRuntimeCycle(
    work,
    Effect.gen(function* () {
      if (++runs === 1) {
        cycle.wake();
        yield* Effect.promise(() => release.promise);
      }
    }),
    () => true,
    "Could not reconcile.",
  );
  try {
    cycle.wake();
    expect(runs).toBe(1);
    release.resolve();
    await Effect.runPromise(cycle.idle);
    expect(runs).toBe(2);
  } finally {
    release.resolve();
    await Effect.runPromise(work.close);
  }
});

test("a completed cycle releases admission for the next wake", async () => {
  const work = createRuntimeWork(() => {});
  let runs = 0;
  const cycle = createRuntimeCycle(
    work,
    Effect.sync(() => {
      runs++;
    }),
    () => true,
    "Could not reconcile.",
  );
  try {
    cycle.wake();
    await Effect.runPromise(cycle.idle);
    expect(runs).toBe(1);
    expect(cycle.busy()).toBe(false);
    cycle.wake();
    await Effect.runPromise(cycle.idle);
    expect(runs).toBe(2);
    expect(cycle.busy()).toBe(false);
  } finally {
    await Effect.runPromise(work.close);
  }
});

test("wakes during a failed cycle coalesce into one non-overlapping follow-up", async () => {
  const failures: string[] = [];
  const work = createRuntimeWork((message) => failures.push(message));
  const release = deferred<void>();
  let runs = 0;
  let concurrent = 0;
  let peak = 0;
  const cycle = createRuntimeCycle(
    work,
    runtimeCall(async () => {
      const run = ++runs;
      peak = Math.max(peak, ++concurrent);
      try {
        if (run === 1) {
          await release.promise;
          throw new Error("Control plane unavailable.");
        }
      } finally {
        concurrent--;
      }
    }),
    () => true,
    "Could not reconcile.",
  );
  try {
    cycle.wake();
    for (let i = 0; i < 20; i++) cycle.wake();
    expect(runs).toBe(1);
    release.resolve();
    await Effect.runPromise(cycle.idle);
    expect(runs).toBe(2);
    expect(peak).toBe(1);
    expect(failures).toEqual(["Could not reconcile."]);
    cycle.wake();
    await Effect.runPromise(cycle.idle);
    expect(runs).toBe(3);
  } finally {
    release.resolve();
    await Effect.runPromise(work.close);
  }
});

test("retiring a host drains its current cycle without running a queued wake", async () => {
  const work = createRuntimeWork(() => {});
  const release = deferred<void>();
  let active = true;
  let runs = 0;
  const cycle = createRuntimeCycle(
    work,
    runtimeCall(async () => {
      runs++;
      await release.promise;
    }),
    () => active,
    "Could not reconcile.",
  );
  cycle.wake();
  cycle.wake();
  active = false;
  let closed = false;
  const closing = Effect.runPromise(work.close).then(() => {
    closed = true;
  });
  try {
    cycle.wake();
    expect(closed).toBe(false);
  } finally {
    release.resolve();
    await closing;
  }
  expect(runs).toBe(1);
  expect(cycle.busy()).toBe(false);
});
