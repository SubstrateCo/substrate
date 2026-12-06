import { fakeTimers } from "./test-support";
import { createWakeLoop } from "./wake-loop";
import { expect, test } from "bun:test";

function loop(due: () => number | undefined = () => undefined) {
  const clock = fakeTimers();
  const runs: number[] = [];
  const worker = createWakeLoop(
    async () => {
      runs.push(clock.timers.now());
      return due();
    },
    { backstopMs: 60_000, timers: clock.timers },
  );
  return { clock, runs, worker };
}

test("an idle loop runs at start and then only at its backstop", async () => {
  const { clock, runs, worker } = loop();
  const stop = worker.start();
  await clock.advance(5 * 60_000);
  expect(runs).toEqual([0, 60_000, 120_000, 180_000, 240_000, 300_000]);
  await stop();
  await clock.advance(5 * 60_000);
  expect(runs).toHaveLength(6);
  expect(clock.pending()).toEqual([]);
});

test("a wake runs at once and restarts the backstop", async () => {
  const { clock, runs, worker } = loop();
  worker.start();
  await clock.advance(10_000);
  worker.wake();
  await clock.settle();
  expect(runs).toEqual([0, 10_000]);
  await clock.advance(59_999);
  expect(runs).toHaveLength(2);
  await clock.advance(1);
  expect(runs).toEqual([0, 10_000, 70_000]);
});

test("a run's due time and a timed wake run the work no later than they ask", async () => {
  const dues = [15_000, 0];
  const { clock, runs, worker } = loop(() => dues.shift());
  worker.start();
  await clock.advance(15_000);
  expect(runs).toEqual([0, 15_000]);
  // A due time that has passed waits a second instead of spinning.
  await clock.advance(1_000);
  expect(runs).toEqual([0, 15_000, 16_000]);
  worker.wake(20_000);
  worker.wake(40_000);
  await clock.advance(30_000);
  expect(runs).toEqual([0, 15_000, 16_000, 20_000]);
  expect(clock.pending()).toEqual([80_000]);
});

test("a wake during a run runs once more after it, and nothing runs twice at once", async () => {
  const clock = fakeTimers();
  let active = 0;
  let most = 0;
  let release: () => void = () => {};
  const worker = createWakeLoop(
    async () => {
      active++;
      most = Math.max(most, active);
      await new Promise<void>((resolve) => (release = resolve));
      active--;
    },
    { backstopMs: 60_000, timers: clock.timers },
  );
  worker.start();
  worker.wake();
  worker.wake();
  release();
  await clock.settle();
  release();
  await clock.settle();
  expect(most).toBe(1);
  expect(active).toBe(0);
  expect(clock.pending()).toEqual([60_000]);
});

test("a failed run is reported and the backstop still runs", async () => {
  const clock = fakeTimers();
  let failures = 0;
  let runs = 0;
  const worker = createWakeLoop(
    async () => {
      runs++;
      throw new Error("Database unavailable");
    },
    { backstopMs: 60_000, timers: clock.timers, reportFailure: () => failures++ },
  );
  worker.start();
  await clock.advance(60_000);
  expect(runs).toBe(2);
  expect(failures).toBe(2);
});
