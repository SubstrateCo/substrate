import { createWakeLoop } from "../../shared/wake-loop";
import { Effect } from "effect";

export const startCalendarSyncLoop = Effect.fn("startCalendarSyncLoop")(function* <E>(
  run: Effect.Effect<number | undefined, E>,
) {
  const work = run.pipe(
    Effect.catch(() => Effect.logWarning("Calendar sync scheduling failed; it will be retried.")),
    Effect.catchDefect(() =>
      Effect.logError("Calendar sync stopped on an unexpected defect; it will be retried."),
    ),
  );
  const loop = yield* createWakeLoop(work, { backstopMs: 5 * 60_000 });
  return { trigger: loop.wake(), idle: loop.idle };
});
