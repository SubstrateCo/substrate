import { createTranscriptRetention, transcriptRetentionMs } from "./retention.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

const day = 24 * 60 * 60_000;

test.each([
  { next: 10 * day, delay: 10 * day },
  { next: 60_000, delay: day },
  { next: null, delay: 20 * day },
])("prunes at startup and after $delay ms, protecting live turns", async ({ next, delay }) => {
  const live = [{ organizationId: "org", turnId: "live-turn" }];
  const prunes: { cutoff: number; keep: Readonly<typeof live> }[] = [];
  const retention = createTranscriptRetention({
    store: {
      events: {
        pruneFinished: async (cutoff, keep) => {
          prunes.push({ cutoff, keep });
          return { deleted: 0, nextFinishedAt: next === null ? null : cutoff + next };
        },
      },
    },
    liveTurnIds: () => live,
    log: () => {},
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const now = 1000 * day;
      yield* TestClock.setTime(now);
      const fiber = yield* retention.pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust(delay - 1);
      expect(prunes).toEqual([{ cutoff: now - transcriptRetentionMs, keep: live }]);
      yield* TestClock.adjust(1);
      expect(prunes.at(1)?.cutoff).toBe(now + delay - transcriptRetentionMs);
      yield* Fiber.interrupt(fiber);
      yield* TestClock.adjust(delay);
      expect(prunes).toHaveLength(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
