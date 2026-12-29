import type { ClaimedWake, WakeOutcome, WakeToSend } from "@substrate/database/external-assistants";

import { BackgroundWorkError } from "../../../shared/background-work-error";
import { createWakeLoop } from "../../../shared/wake-loop";
import { wakeOutcomeOf, type WakeRequest } from "./request";
import { Clock, Effect } from "effect";

interface Dependencies {
  claim: () => Promise<{ claimed: ClaimedWake[]; delay: number | null }>;
  /** The wake as it stands now; null when it is no longer needed. */
  load: (claimed: ClaimedWake) => Promise<WakeToSend | null>;
  build: (claimed: ClaimedWake, wake: WakeToSend) => Promise<WakeRequest>;
  /** Sends one wake and returns the HTTP status. Throws when the receiver cannot be reached. */
  send: (request: WakeRequest) => Promise<number>;
  finish: (
    claimed: ClaimedWake,
    outcome: WakeOutcome,
    subscriptionRevision?: number,
  ) => Promise<void>;
  /** A fixed message: never a URL, a key or a body. */
  reportFailure: (message: string) => void;
}

/**
 * Sends claimed wakes, one at a time. Each is checked again at send time (`load`): a wake for a
 * handled item, a turned-off assistant or an ended channel is skipped.
 */
export const createWakeWorker = Effect.fn("createWakeWorker")(function* (deps: Dependencies) {
  const clock = yield* Clock.Clock;
  async function flush() {
    for (let batch = 0; batch < 10; batch++) {
      const { claimed, delay } = await deps.claim();
      // The queue retains retry and lease deadlines across restarts and intervening commits.
      if (!claimed.length)
        return delay === null ? Infinity : clock.currentTimeMillisUnsafe() + delay;
      for (const wake of claimed) await deliver(wake);
    }
    // More work may be waiting beyond the batch limit.
    return clock.currentTimeMillisUnsafe();
  }

  async function deliver(claimed: ClaimedWake) {
    let outcome: WakeOutcome;
    let wake: WakeToSend | null = null;
    try {
      wake = await deps.load(claimed);
      outcome = wake ? wakeOutcomeOf(await deps.send(await deps.build(claimed, wake))) : "skipped";
    } catch {
      outcome = "retry";
    }
    if (outcome === "retry") deps.reportFailure("An assistant wake failed; it will be retried.");
    try {
      await deps.finish(claimed, outcome, wake?.item.revision);
    } catch {
      // A failed finish keeps its lease. A failed hint may follow a committed finish.
      deps.reportFailure("An assistant wake completion failed.");
    }
  }

  return yield* createWakeLoop(
    Effect.tryPromise({
      try: flush,
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    {
      backstopMs: 5 * 60_000,
      reportFailure: () =>
        deps.reportFailure("Assistant wakes are unavailable; they will be retried."),
    },
  );
});
