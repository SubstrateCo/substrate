import type {
  ClaimedPush,
  NativePushTarget,
  PushDelivery,
  PushTarget,
  WebPushTarget,
} from "@substrate/database/trusted";

export interface NativePush {
  target: NativePushTarget;
  delivery: PushDelivery;
}

interface Dependencies {
  claim: () => Promise<ClaimedPush[]>;
  load: (claimed: ClaimedPush) => Promise<PushDelivery | null>;
  /** Sends one Web Push and returns the push service's HTTP status. Throws when it is unreachable. */
  sendWeb?: (target: WebPushTarget, delivery: PushDelivery) => Promise<number>;
  /** Sends native pushes in as few requests as the service allows; one outcome per push, in order. */
  sendNative?: (pushes: NativePush[]) => Promise<Outcome[]>;
  forget: (target: PushTarget) => Promise<void>;
  finish: (claimed: ClaimedPush, retry: boolean) => Promise<void>;
  reportFailure: (message: string) => void;
  now?: () => number;
}

export type Outcome = "sent" | "gone" | "retry" | "rejected";

function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || status >= 500) return "retry";
  return "rejected";
}

const claimKey = (claimed: ClaimedPush) => `${claimed.kind}:${claimed.id}`;
const targetKey = (target: PushTarget) =>
  target.kind === "web" ? `web:${target.endpoint}` : `${target.provider}:${target.token}`;

/** A claim's record of finished targets is dropped after this, long after its last retry. */
const deliveredLifetimeMs = 60 * 60_000;

/**
 * Sends claimed pushes to browsers and native devices. The native pushes of one claimed batch go
 * out together. A retry sends only to the targets whose last attempt failed for a reason that
 * may pass; after a restart it sends to every target again, so a device can then receive the
 * alert twice.
 */
export class PushWorker {
  private running: Promise<void> | undefined;
  /** Per claim that waits for a retry, the targets that need no further attempt. */
  private readonly finished = new Map<string, { at: number; targets: Set<string> }>();

  constructor(private readonly dependencies: Dependencies) {}

  trigger() {
    this.running ??= this.flush()
      .catch(() =>
        this.dependencies.reportFailure("Push is unavailable; pending alerts will be retried."),
      )
      .finally(() => {
        this.running = undefined;
      });
  }

  async idle() {
    await this.running;
  }

  private now() {
    return this.dependencies.now?.() ?? Date.now();
  }

  private async flush() {
    for (let batch = 0; batch < 10; batch++) {
      const claimed = await this.dependencies.claim();
      if (!claimed.length) return;
      await this.deliver(claimed);
    }
  }

  /** The delivery without the targets that an earlier attempt of this claim finished. */
  private unfinished(claimed: ClaimedPush, delivery: PushDelivery | null) {
    const finished = this.finished.get(claimKey(claimed))?.targets;
    if (!delivery || !finished) return delivery;
    return {
      ...delivery,
      targets: delivery.targets.filter((target) => !finished.has(targetKey(target))),
    };
  }

  private async deliver(batch: ClaimedPush[]) {
    const at = this.now();
    for (const [key, entry] of this.finished)
      if (entry.at + deliveredLifetimeMs <= at) this.finished.delete(key);

    const loaded: { claimed: ClaimedPush; delivery: PushDelivery | null; failed: boolean }[] = [];
    for (const claimed of batch) {
      try {
        const delivery = this.unfinished(claimed, await this.dependencies.load(claimed));
        loaded.push({ claimed, delivery, failed: false });
      } catch {
        loaded.push({ claimed, delivery: null, failed: true });
      }
    }
    const outcomes = loaded.map(() => new Map<PushTarget, Outcome>());
    await Promise.all([this.sendNative(loaded, outcomes), this.sendWeb(loaded, outcomes)]);

    for (const [index, { claimed, failed }] of loaded.entries()) {
      const results = outcomes[index]!;
      let retry = failed;
      try {
        await Promise.all(
          [...results].flatMap(([target, outcome]) =>
            outcome === "gone" ? [this.dependencies.forget(target)] : [],
          ),
        );
        retry ||= [...results.values()].includes("retry");
      } catch {
        retry = true;
      }
      if (retry) {
        const entry = this.finished.get(claimKey(claimed)) ?? { at, targets: new Set<string>() };
        for (const [target, outcome] of results)
          if (outcome !== "retry") entry.targets.add(targetKey(target));
        this.finished.set(claimKey(claimed), { ...entry, at });
        this.dependencies.reportFailure("A push delivery failed; it will be retried.");
      } else this.finished.delete(claimKey(claimed));
      await this.dependencies.finish(claimed, retry);
    }
  }

  /** Web Push goes out per claim, to each of its browsers at once. */
  private async sendWeb(
    loaded: { delivery: PushDelivery | null }[],
    outcomes: Map<PushTarget, Outcome>[],
  ) {
    const { sendWeb } = this.dependencies;
    for (const [index, { delivery }] of loaded.entries()) {
      if (!delivery) continue;
      const targets = delivery.targets.filter((target) => target.kind === "web");
      const results = await Promise.all(
        targets.map(async (target): Promise<Outcome> => {
          if (!sendWeb) return "rejected";
          try {
            return outcomeOf(await sendWeb(target, delivery));
          } catch {
            return "retry";
          }
        }),
      );
      for (const [position, target] of targets.entries())
        outcomes[index]!.set(target, results[position]!);
    }
  }

  /** The native pushes of every claim in the batch go out together. */
  private async sendNative(
    loaded: { delivery: PushDelivery | null }[],
    outcomes: Map<PushTarget, Outcome>[],
  ) {
    const pushes = loaded.flatMap(({ delivery }, index) =>
      (delivery?.targets ?? []).flatMap((target) =>
        target.kind === "native" ? [{ index, target, delivery: delivery! }] : [],
      ),
    );
    if (!pushes.length) return;
    const { sendNative } = this.dependencies;
    let results: Outcome[];
    try {
      results = sendNative
        ? await sendNative(pushes.map(({ target, delivery }) => ({ target, delivery })))
        : pushes.map(() => "rejected");
    } catch {
      results = pushes.map(() => "retry");
    }
    for (const [position, { index, target }] of pushes.entries())
      outcomes[index]!.set(target, results[position] ?? "retry");
  }
}
