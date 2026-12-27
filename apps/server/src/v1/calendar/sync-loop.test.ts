import { CalendarSyncPersistenceError } from "@substrate/database/calendar";

import { startCalendarSyncLoop } from "./sync-loop";
import { expect, test } from "bun:test";
import { Clock, Effect, Exit, Logger, Scope } from "effect";
import { TestClock } from "effect/testing";

test("idle calendar sync runs at start and every 5 minutes, and stops with its scope", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const scope = yield* Scope.fork(yield* Effect.scope);
      const loop = yield* startCalendarSyncLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return undefined;
        }),
      ).pipe(Effect.provideService(Scope.Scope, scope));
      yield* loop.idle;
      yield* TestClock.adjust(300_000);
      yield* loop.idle;
      yield* TestClock.adjust(300_000);
      yield* loop.idle;
      expect(runs).toEqual([0, 300_000, 600_000]);
      yield* Scope.close(scope, Exit.void);
      yield* TestClock.adjust(600_000);
      expect(runs).toHaveLength(3);
      yield* TestClock.testClockWith((clock) =>
        Effect.sync(() => {
          expect(clock.stateUnsafe().sleeps).toEqual([]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("wakes during active work coalesce into one follow-up run", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      const loop = yield* startCalendarSyncLoop(
        Effect.promise(async () => {
          runs++;
          entered.resolve();
          await release.promise;
          return undefined;
        }),
      );
      try {
        yield* Effect.promise(() => entered.promise);
        yield* loop.trigger;
        yield* loop.trigger;
        release.resolve();
        yield* loop.idle;
        expect(runs).toBe(2);
      } finally {
        release.resolve();
      }
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("a failed run waits for a wake or the backstop instead of spinning", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* startCalendarSyncLoop(
        Effect.suspend(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return Effect.fail(
            new CalendarSyncPersistenceError({
              operation: "nextWorkAt",
              cause: new Error("Database unavailable."),
            }),
          );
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

test("unexpected defects are reported without secrets and recover at the backstop", async () => {
  const logs: unknown[] = [];
  const logger = Logger.make(({ message, cause, logLevel }) => {
    logs.push({ message, cause, logLevel });
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      const loop = yield* startCalendarSyncLoop(
        Effect.suspend(() => {
          runs++;
          return runs === 1
            ? Effect.die(new Error("unexpected bug: token=secret"))
            : Effect.succeed(undefined);
        }),
      );
      yield* loop.idle;
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ logLevel: "Error" });
      expect(JSON.stringify(logs)).not.toContain("secret");
      yield* TestClock.adjust(299_999);
      expect(runs).toBe(1);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toBe(2);
    }).pipe(Effect.scoped, Effect.provide([TestClock.layer(), Logger.layer([logger])])),
  );
});
