import { Clock, Effect, Latch, Option, Queue } from "effect";

/** Recovers work left behind by a lost wake or a gate change. */
const calendarBackstopMs = 5 * 60_000;

export const startCalendarSyncLoop = Effect.fn("startCalendarSyncLoop")(function* <E>(
  run: Effect.Effect<number | undefined, E>,
) {
  const wakes = yield* Queue.sliding<void>(1);
  const idle = yield* Latch.make();
  const work = run.pipe(
    Effect.catch(() =>
      Effect.logWarning("Calendar sync scheduling failed; it will be retried.").pipe(
        Effect.as(undefined),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.logError("Calendar sync stopped on an unexpected defect; it will be retried.").pipe(
        Effect.as(undefined),
      ),
    ),
    Effect.uninterruptible,
  );
  yield* Effect.gen(function* () {
    yield* Latch.close(idle);
    const due = yield* work;
    if (Option.isSome(yield* Queue.poll(wakes))) return;
    const now = yield* Clock.currentTimeMillis;
    // An overdue deadline waits a second instead of spinning on clock skew or a backlog.
    const delay = Math.max(1_000, Math.min(due ?? Infinity, now + calendarBackstopMs) - now);
    yield* Effect.sync(() => {
      // Check the mailbox and expose idle atomically with respect to trigger().
      if (Queue.sizeUnsafe(wakes) === 0) Latch.openUnsafe(idle);
    });
    yield* Effect.raceFirst(Queue.take(wakes), Effect.sleep(delay));
  }).pipe(Effect.forever, Effect.ensuring(Latch.open(idle)), Effect.forkScoped);
  // Close the mailbox before the scoped fiber is interrupted; active work drains first.
  yield* Effect.addFinalizer(() => Queue.shutdown(wakes));
  return {
    trigger: Effect.sync(() => {
      if (Queue.offerUnsafe(wakes, undefined)) Latch.closeUnsafe(idle);
    }),
    idle: idle.await,
  };
});
