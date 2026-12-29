import { Clock, Context, Effect, Latch, Queue } from "effect";

export const WakeLoopStart = Context.Reference<Effect.Effect<void>>("server/WakeLoopStart", {
  defaultValue: () => Effect.void,
});

/**
 * Runs once on acquisition, then on wakes, returned due times, or the recovery backstop.
 * Wakes coalesce, work never overlaps, and closing the scope drains the active run.
 */
export const createWakeLoop = Effect.fnUntraced(function* <E, R>(
  run: Effect.Effect<number | undefined | void, E, R>,
  options: { backstopMs: number; reportFailure?: (error: E) => void },
) {
  const clock = yield* Clock.Clock;
  const changes = yield* Queue.sliding<void>(1);
  const idle = yield* Latch.make();
  let again = false;
  let requestedAt: number | undefined;
  const readPending = () => ({ again, at: requestedAt });
  const work = run.pipe(
    Effect.catch((error) => Effect.sync(() => options.reportFailure?.(error))),
    Effect.catchDefect(() =>
      Effect.logError("Background work stopped on an unexpected defect; it will be retried."),
    ),
    // A committed operation must settle before its owner releases resources.
    Effect.uninterruptible,
  );
  const pass = Effect.gen(function* () {
    yield* Latch.close(idle);
    again = false;
    requestedAt = undefined;
    const due = yield* work;
    const now = yield* Clock.currentTimeMillis;
    // Overdue work waits a second, so clock skew and backlogs cannot spin.
    const plannedAt = Math.max(now + 1_000, Math.min(due ?? Infinity, now + options.backstopMs));
    for (;;) {
      const pending = readPending();
      if (pending.again) return;
      const current = yield* Clock.currentTimeMillis;
      const at = Math.min(plannedAt, pending.at ?? Infinity);
      if (at <= current) return;
      yield* Effect.sync(() => {
        if (!again) Latch.openUnsafe(idle);
      });
      yield* Effect.raceFirst(Queue.take(changes), Effect.sleep(at - current));
    }
  });
  const start = yield* WakeLoopStart;
  yield* start.pipe(
    Effect.interruptible,
    Effect.andThen(Effect.forever(pass)),
    Effect.ensuring(Latch.open(idle)),
    Effect.forkScoped,
  );
  // Reject new wakes before interrupting the scoped fiber; active work drains first.
  yield* Effect.addFinalizer(() => Queue.shutdown(changes));
  return {
    wake: (at?: number) =>
      Effect.sync(() => {
        if (!Queue.offerUnsafe(changes, undefined)) return;
        if (at === undefined || at <= clock.currentTimeMillisUnsafe()) {
          again = true;
          Latch.closeUnsafe(idle);
        } else requestedAt = Math.min(requestedAt ?? Infinity, at);
      }),
    idle: idle.await,
  };
});
