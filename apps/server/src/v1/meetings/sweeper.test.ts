import { realtimeKeys } from "@substrate/contracts/realtime";

import { fakeTimers } from "../../shared/test-support";
import { createMeetingSweeper } from "./sweeper";
import { expect, test } from "bun:test";

function setup() {
  const clock = fakeTimers();
  let work = false;
  const probes: number[] = [];
  const sweeps: number[] = [];
  const cleanups: number[] = [];
  const sweeper = createMeetingSweeper(
    {
      hasWork: async () => {
        probes.push(clock.timers.now());
        return work;
      },
      sweep: async () => {
        sweeps.push(clock.timers.now());
      },
      cleanup: async () => {
        cleanups.push(clock.timers.now());
      },
    },
    clock.timers,
  );
  return {
    clock,
    sweeper,
    probes,
    sweeps,
    cleanups,
    setWork: (value: boolean) => (work = value),
  };
}

const meetingHint = { audience: realtimeKeys.conversation("c"), domain: "meetings" as const };

test("without meeting work the sweeper checks once a minute instead of every 5 s", async () => {
  const s = setup();
  s.sweeper.start();
  await s.clock.advance(5 * 60_000);
  expect(s.probes).toEqual([0, 60_000, 120_000, 180_000, 240_000, 300_000]);
  expect(s.sweeps).toEqual([]);
  // Unrelated hints do not wake it.
  s.sweeper.changed([{ domain: "messaging" }]);
  await s.clock.advance(5_000);
  expect(s.probes).toHaveLength(6);
});

test("a meetings hint starts the 5 s sweep, which runs while work remains", async () => {
  const s = setup();
  s.sweeper.start();
  await s.clock.advance(10_000);
  s.setWork(true);
  s.sweeper.changed([meetingHint]);
  await s.clock.advance(15_000);
  expect(s.sweeps).toEqual([15_000, 20_000, 25_000]);
  expect(s.cleanups).toEqual(s.sweeps);
  // Hints during a live call do not add runs.
  s.sweeper.changed([meetingHint]);
  s.sweeper.changed([meetingHint]);
  s.setWork(false);
  await s.clock.advance(5_000);
  expect(s.sweeps).toEqual([15_000, 20_000, 25_000]);
  await s.clock.advance(55_000);
  expect(s.probes).toEqual([0, 15_000, 20_000, 25_000, 30_000]);
  await s.clock.advance(5_000);
  expect(s.probes.at(-1)).toBe(90_000);
});
