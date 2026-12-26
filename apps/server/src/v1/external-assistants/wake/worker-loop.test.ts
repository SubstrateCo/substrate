import { createWakeWorker } from "./worker";
import { expect, test } from "bun:test";
import { Clock, Effect } from "effect";
import { TestClock } from "effect/testing";

test("an intervening commit does not postpone retries with different deadlines", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const claims: number[] = [];
      const loop = yield* createWakeWorker({
        async claim() {
          claims.push(clock.currentTimeMillisUnsafe());
          if (claims.length > 1) return [];
          return [2, 1].map((attempt) => ({
            id: String(attempt),
            channelId: "channel",
            itemId: "item",
            attempt,
          }));
        },
        async load() {
          throw new Error("unavailable");
        },
        build: async () => {
          throw new Error("unavailable");
        },
        send: async () => 200,
        retryDelayMs: (attempt) => attempt * 60_000,
        finish: async () => {},
        reportFailure: () => {},
      });
      yield* loop.idle;
      yield* TestClock.adjust(10_000);
      yield* loop.wake();
      yield* loop.idle;
      yield* TestClock.adjust(50_000);
      yield* loop.idle;
      yield* TestClock.adjust(60_000);
      yield* loop.idle;
      expect(claims).toEqual([0, 0, 10_000, 60_000, 120_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
