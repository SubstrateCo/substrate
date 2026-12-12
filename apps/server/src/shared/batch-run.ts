import { createWakeLoop } from "./wake-loop";
import { Clock, Effect } from "effect";

export interface BatchRunResult {
  retryAt?: number;
  backlog: boolean;
}

export const startBatchLoop = Effect.fnUntraced(function* (work: Effect.Effect<BatchRunResult>) {
  let retryAt: number | undefined;
  const loop = yield* createWakeLoop(
    Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis;
      if (retryAt !== undefined && retryAt <= started) retryAt = undefined;
      const result = yield* work;
      if (result.retryAt !== undefined) retryAt = Math.min(retryAt ?? Infinity, result.retryAt);
      return result.backlog ? started : retryAt;
    }),
    { backstopMs: 5 * 60_000 },
  );
  return { trigger: loop.wake(), idle: loop.idle };
});
