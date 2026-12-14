import { startBatchLoop, type BatchRunResult } from "../../../shared/batch-run";
import { Effect } from "effect";

export const startSharingMailLoop = Effect.fn("startSharingMailLoop")(function* (
  run: Effect.Effect<BatchRunResult>,
) {
  const work = run.pipe(
    Effect.catchDefect(() =>
      Effect.logError(
        "Sharing invitation delivery stopped on an unexpected defect; it will be retried.",
      ).pipe(Effect.as({ backlog: false })),
    ),
  );
  return yield* startBatchLoop(work);
});
