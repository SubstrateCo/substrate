import { startSharingMailLoop } from "./mail-loop";
import { expect, test } from "bun:test";
import { Clock, Deferred, Effect, Exit, Fiber, Logger, Scope } from "effect";
import { TestClock } from "effect/testing";

test("wakes during delivery coalesce into one follow-up run without overlapping sends", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let runs = 0;
      let active = 0;
      let maxActive = 0;
      const loop = yield* startSharingMailLoop(
        Effect.gen(function* () {
          runs++;
          maxActive = Math.max(maxActive, ++active);
          if (runs === 1) {
            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(release);
          }
          active--;
          return { backlog: false };
        }),
      );
      yield* Deferred.await(started);
      yield* loop.trigger;
      yield* loop.trigger;
      yield* Deferred.succeed(release, undefined);
      yield* loop.idle;
      expect(runs).toBe(2);
      expect(maxActive).toBe(1);
    }).pipe(Effect.scoped),
  );
});

test("an unrelated wake preserves an earlier retry, and a full batch waits a second", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const runs: number[] = [];
      const loop = yield* startSharingMailLoop(
        Effect.sync(() => {
          runs.push(clock.currentTimeMillisUnsafe());
          return { retryAt: runs.length === 1 ? 60_000 : undefined, backlog: runs.length === 3 };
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
      yield* TestClock.adjust(999);
      expect(runs).toHaveLength(3);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toEqual([0, 10_000, 60_000, 61_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("shutdown drains delivery and settlement, then ignores later triggers", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let settled = 0;
      let stopped = false;
      const loop = yield* startSharingMailLoop(
        Effect.gen(function* () {
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          settled++;
          return { backlog: false };
        }),
      ).pipe(Effect.provideService(Scope.Scope, scope));
      yield* Deferred.await(started);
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
      expect(settled).toBe(1);
      yield* loop.trigger;
      yield* loop.idle;
      expect(settled).toBe(1);
    }),
  );
});

test("unexpected defects are reported without mail secrets and recover at the backstop", async () => {
  const logs: unknown[] = [];
  const logger = Logger.make(({ message, cause }) => {
    logs.push({ message, cause });
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      const loop = yield* startSharingMailLoop(
        Effect.suspend(() => {
          runs++;
          return runs === 1
            ? Effect.die(new Error("SMTP password=secret"))
            : Effect.succeed({ backlog: false });
        }),
      );
      yield* loop.idle;
      expect(logs).toHaveLength(1);
      expect(JSON.stringify(logs)).not.toContain("secret");
      yield* TestClock.adjust(299_999);
      expect(runs).toBe(1);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toBe(2);
    }).pipe(Effect.scoped, Effect.provide([TestClock.layer(), Logger.layer([logger])])),
  );
});
