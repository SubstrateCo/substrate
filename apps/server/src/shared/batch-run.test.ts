import { startBatchLoop } from "./batch-run";
import { expect, test } from "bun:test";
import { Clock, Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";

const runTest = (work: Effect.Effect<void, never, Scope.Scope>) =>
  Effect.runPromise(work.pipe(Effect.scoped, Effect.provide(TestClock.layer())));

test("a wake does not discard an earlier retry deadline", async () => {
  await runTest(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* startBatchLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return { retryAt: runs.length === 1 ? 60_000 : undefined, backlog: false };
        }),
      );
      yield* loop.idle;
      yield* TestClock.adjust(10_000);
      yield* loop.trigger;
      yield* loop.idle;
      yield* TestClock.adjust(49_999);
      expect(runs).toEqual([0, 10_000]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 10_000, 60_000]);
      yield* TestClock.adjust(300_000);
      yield* loop.idle;
      expect(runs).toEqual([0, 10_000, 60_000, 360_000]);
    }),
  );
});

test("a full batch resumes after one second without losing future retries", async () => {
  await runTest(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* startBatchLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return { retryAt: runs.length === 1 ? 60_000 : undefined, backlog: runs.length === 1 };
        }),
      );
      yield* loop.idle;
      yield* TestClock.adjust(999);
      expect(runs).toEqual([0]);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 1_000]);
      yield* TestClock.adjust(59_000);
      yield* loop.idle;
      expect(runs).toEqual([0, 1_000, 60_000]);
    }),
  );
});

test("shutdown drains the active flush, discards wakes and cancels waits", async () => {
  await runTest(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let runs = 0;
      let finished = false;
      let closed = false;
      const loop = yield* startBatchLoop(
        Effect.gen(function* () {
          runs++;
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);
          finished = true;
          return { backlog: true, retryAt: 60_000 };
        }),
      ).pipe(Effect.provideService(Scope.Scope, scope));
      yield* Deferred.await(entered);
      yield* loop.trigger;
      yield* loop.trigger;
      const closing = yield* Scope.close(scope, Exit.void).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            closed = true;
          }),
        ),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      expect(closed).toBe(false);
      expect(finished).toBe(false);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(closing);
      expect(closed).toBe(true);
      expect(finished).toBe(true);
      yield* loop.trigger;
      yield* TestClock.adjust(600_000);
      yield* loop.idle;
      expect(runs).toBe(1);
    }),
  );
});

test("wakes during an active flush coalesce into one non-overlapping follow-up", async () => {
  await runTest(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let runs = 0;
      let active = 0;
      let peak = 0;
      const loop = yield* startBatchLoop(
        Effect.gen(function* () {
          runs++;
          peak = Math.max(peak, ++active);
          if (runs === 1) {
            yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(release);
          }
          active--;
          return { backlog: false };
        }),
      );
      yield* Deferred.await(entered);
      yield* loop.trigger;
      yield* loop.trigger;
      yield* loop.trigger;
      yield* Deferred.succeed(release, undefined);
      yield* loop.idle;
      expect(runs).toBe(2);
      expect(peak).toBe(1);
      yield* TestClock.adjust(299_999);
      expect(runs).toBe(2);
    }),
  );
});
