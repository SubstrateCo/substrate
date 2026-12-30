import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectClock } from "../../shared/test-support";
import { createMeetingSweeper } from "./sweeper";
import { expect, test } from "bun:test";
import { Effect } from "effect";

async function setup(turnCleanup?: () => Promise<void>, initialWork = false) {
  let idle = Effect.void;
  const clock = await effectClock(0, () => idle);
  let work = initialWork;
  const probes: number[] = [];
  const sweeps: number[] = [];
  const cleanups: number[] = [];
  const turnCleanups: number[] = [];
  const sweeper = await clock.run(
    createMeetingSweeper({
      hasWork: async () => {
        probes.push(clock.now());
        return work;
      },
      sweep: async () => {
        sweeps.push(clock.now());
      },
      cleanupSfu: async () => {
        cleanups.push(clock.now());
      },
      cleanupTurn: async () => {
        turnCleanups.push(clock.now());
        await turnCleanup?.();
      },
    }),
  );
  idle = sweeper.idle;
  return {
    clock,
    sweeper,
    probes,
    sweeps,
    cleanups,
    turnCleanups,
    setWork: (value: boolean) => (work = value),
    [Symbol.asyncDispose]: clock.stop,
  };
}

const meetingHint = { audience: realtimeKeys.conversation("c"), domain: "meetings" as const };

test("without meeting work the sweeper checks once a minute instead of every 5 s", async () => {
  await using s = await setup();
  await s.clock.advance(5 * 60_000);
  expect(s.probes).toEqual([0, 60_000, 120_000, 180_000, 240_000, 300_000]);
  expect(s.sweeps).toEqual([]);
  s.clock.runSync(s.sweeper.changed([{ domain: "messaging" }]));
  await s.clock.advance(5_000);
  expect(s.probes).toHaveLength(6);
});

test("a meetings hint starts the 5 s sweep, which runs while work remains", async () => {
  await using s = await setup();
  await s.clock.advance(10_000);
  s.setWork(true);
  s.clock.runSync(s.sweeper.changed([meetingHint]));
  await s.clock.advance(15_000);
  expect(s.sweeps).toEqual([15_000, 20_000, 25_000]);
  expect(s.cleanups).toEqual(s.sweeps);
  expect(s.turnCleanups).toEqual(s.sweeps);
  s.clock.runSync(s.sweeper.changed([meetingHint]));
  s.clock.runSync(s.sweeper.changed([meetingHint]));
  s.setWork(false);
  await s.clock.advance(5_000);
  expect(s.sweeps).toEqual([15_000, 20_000, 25_000]);
  await s.clock.advance(55_000);
  expect(s.probes).toEqual([0, 15_000, 20_000, 25_000, 30_000]);
  await s.clock.advance(5_000);
  expect(s.probes.at(-1)).toBe(90_000);
});

test("a blocked relay pass cannot hold later SFU cleanup passes behind it", async () => {
  const release = Promise.withResolvers<void>();
  await using s = await setup(() => release.promise, true);
  try {
    await s.clock.advance(15_000);
    expect(s.cleanups).toEqual([0, 5_000, 10_000, 15_000]);
    expect(s.sweeps).toEqual(s.cleanups);
    expect(s.turnCleanups).toEqual([0]);
  } finally {
    release.resolve();
  }
  await s.clock.advance(5_000);
  expect(s.turnCleanups).toEqual([0, 20_000]);
});

test("shutdown cancels the next sweep before waiting for a running provider cleanup", async () => {
  const release = Promise.withResolvers<void>();
  const s = await setup(() => release.promise, true);
  let stopping: Promise<void> | undefined;
  let stopped = false;
  try {
    await s.clock.advance(0);
    expect(s.turnCleanups).toEqual([0]);
    stopping = s.clock.stop().then(() => {
      stopped = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(stopped).toBe(false);
    expect(s.clock.pending()).toEqual([]);
  } finally {
    release.resolve();
    await (stopping ?? s.clock.stop());
  }
  expect(stopped).toBe(true);
});
