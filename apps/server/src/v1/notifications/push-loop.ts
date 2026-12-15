import { startBatchLoop, type BatchRunResult } from "../../shared/batch-run";
import { Effect } from "effect";

export const startPushLoop = Effect.fn("startPushLoop")(function* <E>(
  run: Effect.Effect<BatchRunResult, E>,
) {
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
  );
  return yield* startBatchLoop(work);
});
