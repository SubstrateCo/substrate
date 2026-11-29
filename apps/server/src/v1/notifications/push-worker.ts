import type { ClaimedPush, PushDelivery } from "@substrate/database/trusted";

type Subscription = PushDelivery["subscriptions"][number];

interface Dependencies {
  claim: () => Promise<ClaimedPush[]>;
  load: (claimed: ClaimedPush) => Promise<PushDelivery | null>;
  /** Sends one push and returns the push service's HTTP status. Throws when it is unreachable. */
  send: (subscription: Subscription, delivery: PushDelivery) => Promise<number>;
  forget: (endpoint: string) => Promise<void>;
  finish: (claimed: ClaimedPush, retry: boolean) => Promise<void>;
  reportFailure: (message: string) => void;
}

type Outcome = "sent" | "gone" | "retry" | "rejected";

function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || status >= 500) return "retry";
  return "rejected";
}

/**
 * Sends claimed Web Push deliveries. A retry sends to every live subscription again, so a device
 * that already received the alert can receive it twice.
 */
export class PushWorker {
  private running: Promise<void> | undefined;

  constructor(private readonly dependencies: Dependencies) {}

  trigger() {
    this.running ??= this.flush()
      .catch(() =>
        this.dependencies.reportFailure("Web Push is unavailable; pending alerts will be retried."),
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
      for (const push of claimed) await this.deliver(push);
    }
  }

  private async deliver(claimed: ClaimedPush) {
    let retry = false;
    try {
      const delivery = await this.dependencies.load(claimed);
      if (delivery) {
        const outcomes = await Promise.all(
          delivery.subscriptions.map(async (subscription): Promise<Outcome> => {
            try {
              return outcomeOf(await this.dependencies.send(subscription, delivery));
            } catch {
              return "retry";
            }
          }),
        );
        await Promise.all(
          delivery.subscriptions
            .filter((_, index) => outcomes[index] === "gone")
            .map((subscription) => this.dependencies.forget(subscription.endpoint)),
        );
        retry = outcomes.includes("retry");
      }
    } catch {
      retry = true;
    }
    if (retry) this.dependencies.reportFailure("A Web Push delivery failed; it will be retried.");
    await this.dependencies.finish(claimed, retry);
  }
}
