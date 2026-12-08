import type { ClaimedWake, WakeOutcome, WakeToSend } from "@substrate/database/external-assistants";

import { wakeOutcomeOf, type WakeRequest } from "./request";

interface Dependencies {
  claim: () => Promise<ClaimedWake[]>;
  /** The wake as it stands now; null when it is no longer needed. */
  load: (claimed: ClaimedWake) => Promise<WakeToSend | null>;
  /** The request to send; null when the server cannot send this kind. */
  build: (claimed: ClaimedWake, wake: WakeToSend) => Promise<WakeRequest | null>;
  /** Sends one wake and returns the HTTP status. Throws when the receiver cannot be reached. */
  send: (request: WakeRequest) => Promise<number>;
  finish: (claimed: ClaimedWake, outcome: WakeOutcome) => Promise<void>;
  /** A fixed message: never a URL, a key or a body. */
  reportFailure: (message: string) => void;
}

/**
 * Sends claimed wakes, one at a time. Each is checked again at send time (`load`): a wake for a
 * handled item, a turned-off assistant or an ended channel is skipped.
 */
export class WakeWorker {
  private running: Promise<void> | undefined;

  constructor(private readonly dependencies: Dependencies) {}

  trigger() {
    this.running ??= this.flush()
      .catch(() =>
        this.dependencies.reportFailure("Assistant wakes are unavailable; they will be retried."),
      )
      .finally(() => {
        this.running = undefined;
      });
  }

  async idle() {
    await this.running;
  }

  private async flush() {
    for (let batch = 0; batch < 10; batch++) {
      const claimed = await this.dependencies.claim();
      if (!claimed.length) return;
      for (const wake of claimed) await this.deliver(wake);
    }
  }

  private async deliver(claimed: ClaimedWake) {
    let outcome: WakeOutcome;
    try {
      outcome = await this.attempt(claimed);
    } catch {
      outcome = "retry";
    }
    if (outcome === "retry")
      this.dependencies.reportFailure("An assistant wake failed; it will be retried.");
    await this.dependencies.finish(claimed, outcome);
  }

  private async attempt(claimed: ClaimedWake): Promise<WakeOutcome> {
    const wake = await this.dependencies.load(claimed);
    if (!wake) return "skipped";
    const request = await this.dependencies.build(claimed, wake);
    if (!request) return "skipped";
    return wakeOutcomeOf(await this.dependencies.send(request));
  }
}
