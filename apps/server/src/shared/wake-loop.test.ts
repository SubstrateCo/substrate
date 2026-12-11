import { createWakeLoop } from "./wake-loop";
import { expect, test } from "bun:test";
import { Clock, Deferred, Effect, Exit, Fiber, Logger, Scope } from "effect";
import { TestClock } from "effect/testing";

test("server callbacks can acquire and wake synchronously, then drain asynchronously", async () => {
  const scope = Effect.runSync(Scope.make());
  let runs = 0;
  const loop = Effect.runSync(
    createWakeLoop(
      Effect.sync(() => {
        runs++;
      }),
      { backstopMs: 60_000 },
    ).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  try {
    await Effect.runPromise(loop.idle);
    Effect.runSync(loop.wake());
    await Effect.runPromise(loop.idle);
    expect(runs).toBe(2);
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
  Effect.runSync(loop.wake());
  expect(runs).toBe(2);
});

test("an idle loop runs at start and its backstop; immediate wakes restart the backstop", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* createWakeLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
        }),
        { backstopMs: 60_000 },
      );
      yield* loop.idle;
      yield* TestClock.adjust(60_000);
      yield* loop.idle;
      yield* TestClock.adjust(10_000);
      yield* loop.wake();
      yield* loop.idle;
      yield* TestClock.adjust(59_999);
      expect(runs).toEqual([0, 60_000, 70_000]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 60_000, 70_000, 130_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("due times avoid busy loops, and later timed wakes cannot postpone earlier work", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const dues = [15_000, 0];
      const loop = yield* createWakeLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return dues.shift();
        }),
        { backstopMs: 60_000 },
      );
      yield* loop.idle;
      yield* TestClock.adjust(15_000);
      yield* loop.idle;
      yield* TestClock.adjust(999);
      expect(runs).toEqual([0, 15_000]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      yield* loop.wake(20_000);
      yield* loop.wake(40_000);
      yield* TestClock.adjust(4_000);
      yield* loop.idle;
      expect(runs).toEqual([0, 15_000, 16_000, 20_000]);
      yield* TestClock.adjust(59_999);
      expect(runs).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("wakes during active work coalesce without overlap, and closed loops ignore wakes", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let runs = 0;
      let active = 0;
      let most = 0;
      const loop = yield* createWakeLoop(
        Effect.gen(function* () {
          runs++;
          most = Math.max(most, ++active);
          if (runs === 1) {
            yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(release);
          }
          active--;
        }),
        { backstopMs: 60_000 },
      ).pipe(Effect.provideService(Scope.Scope, scope));
      yield* Deferred.await(entered);
      yield* loop.wake();
      yield* loop.wake();
      yield* Deferred.succeed(release, undefined);
      yield* loop.idle;
      expect(runs).toBe(2);
      expect(most).toBe(1);
      yield* Scope.close(scope, Exit.void);
      yield* loop.wake();
      yield* loop.idle;
      expect(runs).toBe(2);
    }),
  );
});

test("a future wake received during active work survives completion without an early run", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const runs: number[] = [];
      const loop = yield* createWakeLoop(
        Effect.gen(function* () {
          runs.push(clock.currentTimeMillisUnsafe());
          if (runs.length === 1) {
            yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(release);
          }
        }),
        { backstopMs: 60_000 },
      );
      yield* Deferred.await(entered);
      yield* loop.wake(10_000);
      yield* loop.wake(20_000);
      yield* Deferred.succeed(release, undefined);
      yield* loop.idle;
      yield* TestClock.adjust(9_999);
      expect(runs).toEqual([0]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 10_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("typed failures and defects recover at the backstop without logging secrets", async () => {
  const logs: unknown[] = [];
  const logger = Logger.make(({ message, cause }) => {
    logs.push({ message, cause });
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      let failures = 0;
      const loop = yield* createWakeLoop(
        Effect.suspend(() => {
          runs++;
          return runs === 1 ? Effect.fail("expected") : Effect.die(new Error("token=secret"));
        }),
        {
          backstopMs: 60_000,
          reportFailure: () => {
            failures++;
          },
        },
      );
      yield* loop.idle;
      expect(failures).toBe(1);
      yield* TestClock.adjust(60_000);
      yield* loop.idle;
      expect(runs).toBe(2);
      expect(logs).toHaveLength(1);
      expect(JSON.stringify(logs)).not.toContain("secret");
      yield* TestClock.adjust(60_000);
      yield* loop.idle;
      expect(runs).toBe(3);
    }).pipe(Effect.scoped, Effect.provide([TestClock.layer(), Logger.layer([logger])])),
  );
});

test("closing a scope waits for active settlement and cancels scheduled work", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let settled = false;
      let runs = 0;
      let stopped = false;
      const loop = yield* createWakeLoop(
        Effect.gen(function* () {
          runs++;
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);
          settled = true;
        }),
        { backstopMs: 60_000 },
      ).pipe(Effect.provideService(Scope.Scope, scope));
      yield* Deferred.await(entered);
      yield* loop.wake();
      const closing = yield* Scope.close(scope, Exit.void).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            stopped = true;
          }),
        ),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      expect(stopped).toBe(false);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(closing);
      expect(settled).toBe(true);
      yield* TestClock.adjust(120_000);
      yield* loop.wake();
      yield* loop.idle;
      expect(runs).toBe(1);
      const clock = yield* TestClock.testClockWith(Effect.succeed);
      expect(clock.stateUnsafe().sleeps).toEqual([]);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
