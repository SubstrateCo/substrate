import { outboxClaimLimit, type OutboxBatch } from "@substrate/database/trusted";

import { createWakeLoop, systemTimers, type Timers } from "../../../shared/wake-loop";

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
  finish: (id: string) => Promise<void>;
  reportFailure: (message: string) => void;
}

export function createOutboxRelay(
  dependencies: Dependencies,
  {
    claimLimit = outboxClaimLimit,
    maxRounds = 50,
    timers = systemTimers,
  }: { claimLimit?: number; maxRounds?: number; timers?: Timers } = {},
) {
  let running: Promise<void> | undefined;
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
        await dependencies.finish(batch.id);
      }
      if (batches.length < claimLimit) return;
    }
  }
  function trigger() {
    running ??= flush()
      .catch(() => dependencies.reportFailure("Realtime relay is unavailable; it will retry."))
      .finally(() => {
        running = undefined;
      });
    return running;
  }
  const loop = createWakeLoop(trigger, { backstopMs: outboxBackstopMs, timers });
  return {
    trigger,
    /** Called after a publish failure: the relay runs once the stored batch is due. */
    retry: () => loop.wake(timers.now() + outboxRetryMs),
    start: () => loop.start(),
  };
}
