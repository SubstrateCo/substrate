import type { PushRunResult } from "./push-worker";
import { Clock, Effect, Latch, Option, Queue } from "effect";

/** Finds pushes whose wake a crash lost, and attempts a crash left claimed. */
const pushBackstopMs = 5 * 60_000;

export const startPushLoop = Effect.fn("startPushLoop")(function* <E>(
  run: Effect.Effect<PushRunResult, E>,
) {
  const wakes = yield* Queue.sliding<void>(1);
  const idle = yield* Latch.make();
  let retryAt: number | undefined;
  const work = run.pipe(
    Effect.catch(() =>
      Effect.logWarning("Web Push is unavailable; pending alerts will be retried.").pipe(
        Effect.as({ backlog: false }),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.logError(
        "Web Push stopped on an unexpected defect; pending alerts will be retried.",
      ).pipe(Effect.as({ backlog: false })),
    ),
    // Shutdown drains the active flush, including sends and their database settlement.
    Effect.uninterruptible,
  );
  yield* Effect.gen(function* () {
    yield* Latch.close(idle);
    const started = yield* Clock.currentTimeMillis;
    if (retryAt !== undefined && retryAt <= started) retryAt = undefined;
    const result: PushRunResult = yield* work;
    if (result.retryAt !== undefined) retryAt = Math.min(retryAt ?? Infinity, result.retryAt);
    if (Option.isSome(yield* Queue.poll(wakes))) return;
    const now = yield* Clock.currentTimeMillis;
    const due = result.backlog ? now : (retryAt ?? Infinity);
    const delay = Math.max(1_000, Math.min(due, now + pushBackstopMs) - now);
    yield* Effect.sync(() => {
      if (Queue.sizeUnsafe(wakes) === 0) Latch.openUnsafe(idle);
    });
    yield* Effect.raceFirst(Queue.take(wakes), Effect.sleep(delay));
  }).pipe(Effect.forever, Effect.ensuring(Latch.open(idle)), Effect.forkScoped);
  yield* Effect.addFinalizer(() => Queue.shutdown(wakes));
  return {
    trigger: Effect.sync(() => {
      if (Queue.offerUnsafe(wakes, undefined)) Latch.closeUnsafe(idle);
    }),
    idle: idle.await,
  };
});
