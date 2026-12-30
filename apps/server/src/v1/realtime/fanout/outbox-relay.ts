import { outboxClaimLimit, type OutboxBatch } from "@substrate/database/trusted";

import { tryBackgroundWork } from "../../../shared/background-work-error";
import { createWakeLoop } from "../../../shared/wake-loop";
import { Clock, Effect } from "effect";

/**
 * Finds batches that no publish failure announced: a crash, or another instance's failure. Clients
 * of a crashed instance resync when they reconnect elsewhere, so only the rest wait this long.
 */
const outboxBackstopMs = 5 * 60_000;
/** A stored batch is due 10 seconds after its commit; the relay looks a moment later. */
const outboxRetryMs = 11_000;

interface Dependencies {
  claim: () => Promise<(OutboxBatch & { retryMs: number | null })[]>;
  send: (message: string) => Promise<void>;
  /** Queues the batched outbox delete. Does not wait for it. */
  finish: (id: string) => void;
  reportFailure: (message: string) => void;
}

export const createOutboxRelay = Effect.fn("createOutboxRelay")(function* (
  dependencies: Dependencies,
  {
    claimLimit = outboxClaimLimit,
    maxRounds = 50,
  }: { claimLimit?: number; maxRounds?: number } = {},
) {
  const clock = yield* Clock.Clock;
  // Earlier wakes must not forget later retries. Keep one deadline per second.
  const retries = new Set<number>();
  function schedule(delay: number) {
    const at = Math.ceil((clock.currentTimeMillisUnsafe() + delay) / 1_000) * 1_000;
    retries.add(at);
    return at;
  }
  const flush = Effect.gen(function* () {
    const started = clock.currentTimeMillisUnsafe();
    for (const at of retries) if (at <= started) retries.delete(at);
    for (let round = 0; round < maxRounds; round++) {
      const batches = yield* tryBackgroundWork(() => dependencies.claim());
      // Pipeline one bounded claim on the shared connection. All sends get the
      // same one-second transport budget within the shortest five-second lease.
      const [, failed] = yield* Effect.partition(
        batches,
        (batch) =>
          Effect.tryPromise({
            try: async () => {
              await dependencies.send(JSON.stringify(batch.changes));
              dependencies.finish(batch.id);
            },
            catch: () => batch,
          }),
        { concurrency: "unbounded" },
      );
      if (failed.length) {
        for (const { retryMs } of failed) {
          if (retryMs !== null) schedule(retryMs);
        }
        dependencies.reportFailure("Realtime relay could not publish some batches.");
        if (batches.length === claimLimit && failed.every(({ retryMs }) => retryMs === null)) {
          schedule(outboxRetryMs);
        }
        break;
      }
      if (batches.length < claimLimit) break;
      if (round + 1 === maxRounds) return started;
    }
    return Math.min(...retries);
  });
  const loop = yield* createWakeLoop(
    flush.pipe(
      Effect.catch(() => {
        dependencies.reportFailure("Realtime relay is unavailable; it will retry.");
        schedule(outboxRetryMs);
        return Effect.succeed(Math.min(...retries));
      }),
    ),
    {
      backstopMs: outboxBackstopMs,
    },
  );
  return {
    trigger: loop.wake().pipe(Effect.andThen(loop.idle)),
    idle: loop.idle,
    /** Called after a publish failure: the relay runs once the stored batch is due. */
    retry: Effect.suspend(() => loop.wake(schedule(outboxRetryMs))),
  };
});
