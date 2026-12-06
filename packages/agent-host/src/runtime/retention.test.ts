import { createTranscriptRetention, transcriptRetentionMs } from "./retention.ts";
import { expect, test } from "bun:test";

const day = 24 * 60 * 60_000;

function fixture(nextFinishedAt: (cutoff: number) => number | null) {
  let now = 1_000 * day;
  const timers: { at: number; run: () => void }[] = [];
  const prunes: { cutoff: number; keep: readonly string[] }[] = [];
  const retention = createTranscriptRetention({
    store: {
      events: {
        pruneFinished: async (cutoff: number, keep: readonly string[]) => {
          prunes.push({ cutoff, keep });
          return { deleted: 0, nextFinishedAt: nextFinishedAt(cutoff) };
        },
      },
    },
    later: (run, milliseconds) => {
      const timer = { at: now + milliseconds, run };
      timers.push(timer);
      return () => timers.splice(timers.indexOf(timer), 1);
    },
    now: () => now,
    liveTurnIds: () => ["live-turn"],
    log: () => {},
  });
  return {
    retention,
    prunes,
    timers,
    async advanceTo(at: number) {
      now = at;
      for (const timer of timers.filter((entry) => entry.at <= at)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
        await Promise.resolve();
        await Promise.resolve();
      }
    },
    now: () => now,
  };
}

test("prunes at start and then once at the time the next turn end crosses 90 days", async () => {
  const f = fixture((cutoff) => cutoff + 10 * day);
  await f.retention.start();
  expect(f.prunes).toEqual([{ cutoff: f.now() - transcriptRetentionMs, keep: ["live-turn"] }]);
  // One timer, not a poll: at the next turn end plus 90 days.
  expect(f.timers.map((timer) => timer.at)).toEqual([f.now() + 10 * day]);
  await f.advanceTo(f.now() + 10 * day);
  expect(f.prunes).toHaveLength(2);
  f.retention.stop();
  expect(f.timers).toEqual([]);
});

test("prunes at most once a day, even when the next turn end is due sooner", async () => {
  const f = fixture((cutoff) => cutoff + 60_000);
  await f.retention.start();
  expect(f.timers.map((timer) => timer.at)).toEqual([f.now() + day]);
});
