import type { SharingMailRunResult } from "./mail-worker";
import { Clock, Effect, Latch, Option, Queue } from "effect";

/** Finds invitations whose wake a crash lost, and attempts a crash left claimed. */
const sharingMailBackstopMs = 5 * 60_000;

export const startSharingMailLoop = Effect.fn("startSharingMailLoop")(function* (
  run: Effect.Effect<SharingMailRunResult>,
) {
  const wakes = yield* Queue.sliding<void>(1);
  const idle = yield* Latch.make();
  let retryAt: number | undefined;
  const work = run.pipe(
    Effect.catchDefect(() =>
      Effect.logError(
        "Sharing invitation delivery stopped on an unexpected defect; it will be retried.",
      ).pipe(Effect.as({ backlog: false })),
    ),
    // Finish the active send and settle its claim before shutdown releases the worker.
    Effect.uninterruptible,
  );
  yield* Effect.gen(function* () {
    yield* Latch.close(idle);
    const started = yield* Clock.currentTimeMillis;
    if (retryAt !== undefined && retryAt <= started) retryAt = undefined;
    const result: SharingMailRunResult = yield* work;
    if (result.retryAt !== undefined) retryAt = Math.min(retryAt ?? Infinity, result.retryAt);
    if (Option.isSome(yield* Queue.poll(wakes))) return;
    const now = yield* Clock.currentTimeMillis;
    const due = result.backlog ? now : (retryAt ?? Infinity);
    const delay = Math.max(1_000, Math.min(due, now + sharingMailBackstopMs) - now);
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
