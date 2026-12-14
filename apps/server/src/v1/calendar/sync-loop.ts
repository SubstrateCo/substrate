import { createWakeLoop } from "../../shared/wake-loop";
import { Effect } from "effect";

export const startCalendarSyncLoop = Effect.fn("startCalendarSyncLoop")(function* <E>(
  run: Effect.Effect<number | undefined, E>,
) {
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
  );
  const loop = yield* createWakeLoop(work, { backstopMs: 5 * 60_000 });
  return { trigger: loop.wake(), idle: loop.idle };
});
