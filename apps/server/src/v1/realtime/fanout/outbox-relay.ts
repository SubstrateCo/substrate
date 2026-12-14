import { outboxClaimLimit, type OutboxBatch } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../../shared/background-work-error";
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
  claim: () => Promise<OutboxBatch[]>;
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
  async function flush() {
    for (let round = 0; round < maxRounds; round++) {
      const batches = await dependencies.claim();
      for (const batch of batches) {
        try {
          await dependencies.send(JSON.stringify(batch.changes));
        } catch {
          dependencies.reportFailure("Realtime relay could not publish; it will retry.");
          return;
        }
        dependencies.finish(batch.id);
      }
      if (batches.length < claimLimit) return;
    }
  }
  const loop = yield* createWakeLoop(
    Effect.tryPromise({
      try: flush,
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    {
      backstopMs: outboxBackstopMs,
      reportFailure: () =>
        dependencies.reportFailure("Realtime relay is unavailable; it will retry."),
    },
  );
  return {
    trigger: loop.wake().pipe(Effect.andThen(loop.idle)),
    idle: loop.idle,
    /** Called after a publish failure: the relay runs once the stored batch is due. */
    retry: Effect.suspend(() => loop.wake(clock.currentTimeMillisUnsafe() + outboxRetryMs)),
  };
});
