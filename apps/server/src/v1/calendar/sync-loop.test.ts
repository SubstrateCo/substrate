import { startCalendarSyncLoop } from "./sync-loop";
import { expect, test } from "bun:test";
import { Clock, Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

test("a failed run waits for a wake or the backstop instead of spinning", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* startCalendarSyncLoop(
        Effect.suspend(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return Effect.fail(new Error("Database unavailable."));
        }),
      );
      yield* loop.idle;
      yield* TestClock.adjust(299_999);
      expect(runs).toEqual([0]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 300_000]);
      yield* loop.trigger;
      yield* loop.idle;
      expect(runs).toEqual([0, 300_000, 300_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("overdue work waits one second, and a wake replaces the pending deadline", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* startCalendarSyncLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return runs.length === 1 ? 0 : undefined;
        }),
      );
      yield* loop.idle;
      yield* TestClock.adjust(999);
      expect(runs).toEqual([0]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      yield* TestClock.adjust(9_000);
      yield* loop.trigger;
      yield* loop.idle;
      yield* TestClock.adjust(299_999);
      expect(runs).toEqual([0, 1_000, 10_000]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 1_000, 10_000, 310_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("the server can acquire and trigger synchronously, then close the scope asynchronously", async () => {
  const scope = Effect.runSync(Scope.make());
  let runs = 0;
  const loop = Effect.runSync(
    startCalendarSyncLoop(
      Effect.sync(() => {
        runs++;
        return undefined;
      }),
    ).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  try {
    await Effect.runPromise(loop.idle);
    Effect.runSync(loop.trigger);
    await Effect.runPromise(loop.idle);
    expect(runs).toBe(2);
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
  Effect.runSync(loop.trigger);
  expect(runs).toBe(2);
});
