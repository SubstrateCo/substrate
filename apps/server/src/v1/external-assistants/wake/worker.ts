import type { ClaimedWake, WakeOutcome, WakeToSend } from "@substrate/database/external-assistants";

import { BackgroundWorkError } from "../../../shared/background-work-error";
import { createWakeLoop } from "../../../shared/wake-loop";
import { wakeOutcomeOf, type WakeRequest } from "./request";
import { Clock, Effect } from "effect";

interface Dependencies {
  claim: () => Promise<ClaimedWake[]>;
  /** The wake as it stands now; null when it is no longer needed. */
  load: (claimed: ClaimedWake) => Promise<WakeToSend | null>;
  /** The request to send; null when the server cannot send this kind. */
  build: (claimed: ClaimedWake, wake: WakeToSend) => Promise<WakeRequest | null>;
  /** Sends one wake and returns the HTTP status. Throws when the receiver cannot be reached. */
  send: (request: WakeRequest) => Promise<number>;
  finish: (claimed: ClaimedWake, outcome: WakeOutcome) => Promise<void>;
  retryDelayMs: (attempt: number) => number | null;
  /** A fixed message: never a URL, a key or a body. */
  reportFailure: (message: string) => void;
}

/**
 * Sends claimed wakes, one at a time. Each is checked again at send time (`load`): a wake for a
 * handled item, a turned-off assistant or an ended channel is skipped.
 */
export const createWakeWorker = Effect.fn("createWakeWorker")(function* (deps: Dependencies) {
  const clock = yield* Clock.Clock;
  // A commit can wake the loop before a retry is due. Keep pending deadlines across runs.
  const retries = new Set<number>();
  async function flush() {
    const now = clock.currentTimeMillisUnsafe();
    for (const at of retries) if (at <= now) retries.delete(at);
    for (let batch = 0; batch < 10; batch++) {
      const claimed = await deps.claim();
      if (!claimed.length) {
        let next = Infinity;
        for (const at of retries) next = Math.min(next, at);
        return next;
      }
      for (const wake of claimed) await deliver(wake);
    }
    // More work may be waiting beyond the batch limit.
    return clock.currentTimeMillisUnsafe();
  }

  async function deliver(claimed: ClaimedWake) {
    let outcome: WakeOutcome;
    try {
      outcome = await attempt(claimed);
    } catch {
      outcome = "retry";
    }
    if (outcome === "retry") deps.reportFailure("An assistant wake failed; it will be retried.");
    await deps.finish(claimed, outcome);
    const delay = outcome === "retry" ? deps.retryDelayMs(claimed.attempt) : null;
    if (delay !== null) retries.add(clock.currentTimeMillisUnsafe() + delay);
  }

  async function attempt(claimed: ClaimedWake): Promise<WakeOutcome> {
    const wake = await deps.load(claimed);
    if (!wake) return "skipped";
    const request = await deps.build(claimed, wake);
    if (!request) return "skipped";
    return wakeOutcomeOf(await deps.send(request));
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
