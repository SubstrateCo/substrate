import type { ClaimedPush, PushDelivery, PushPersistenceError } from "@substrate/database/trusted";

import type { BatchRunResult } from "../../shared/batch-run";
import type { PushTransportError } from "./push-errors";
import { Effect, Result } from "effect";

type Subscription = PushDelivery["subscriptions"][number];

interface Dependencies {
  claim(): Effect.Effect<ClaimedPush[], PushPersistenceError>;
  load(
    claimed: ClaimedPush,
  ): Effect.Effect<PushDelivery | { deferredUntil: number } | null, PushPersistenceError>;
  send(
    subscription: Subscription,
    delivery: PushDelivery,
  ): Effect.Effect<number, PushTransportError>;
  forget(endpoint: string): Effect.Effect<void, PushPersistenceError>;
  finish(
    claimed: ClaimedPush,
    retry: boolean,
  ): Effect.Effect<number | undefined, PushPersistenceError>;
  reportFailure(message: string): void;
}

type Outcome = "sent" | "gone" | "retry" | "rejected";

function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || status >= 500) return "retry";
  return "rejected";
}

/**
 * A retry sends to every live subscription again, so a device that already received the alert can
 * receive it twice. Returns the earliest retry and whether the batch cap may hide more work.
 */
export function createPushWorker(dependencies: Dependencies): Effect.Effect<BatchRunResult> {
  const unavailable = Effect.sync(() =>
    dependencies.reportFailure("Web Push is unavailable; pending alerts will be retried."),
  );
  const deliver = Effect.fn("Push.deliver")(function* (claimed: ClaimedPush) {
    const result = yield* Effect.gen(function* () {
      const delivery = yield* dependencies.load(claimed);
      if (!delivery) return { retry: false };
      if ("deferredUntil" in delivery) return delivery;
      const outcomes = yield* Effect.forEach(
        delivery.subscriptions,
        (subscription) =>
          dependencies.send(subscription, delivery).pipe(
            Effect.map(outcomeOf),
            Effect.catchTag("PushTransportError", () => Effect.succeed("retry" as const)),
          ),
        { concurrency: "unbounded" },
      );
      yield* Effect.forEach(
        delivery.subscriptions.filter((_, index) => outcomes[index] === "gone"),
        (subscription) => dependencies.forget(subscription.endpoint),
        { concurrency: "unbounded", discard: true },
      );
      return { retry: outcomes.includes("retry") };
    }).pipe(Effect.catchTag("PushPersistenceError", () => Effect.succeed({ retry: true })));
    if ("deferredUntil" in result) return result.deferredUntil;
    if (result.retry)
      yield* Effect.sync(() =>
        dependencies.reportFailure("A Web Push delivery failed; it will be retried."),
      );
    return yield* dependencies.finish(claimed, result.retry);
  });

  return Effect.gen(function* () {
    let next: number | undefined;
    for (let batch = 0; batch < 10; batch++) {
      const result = yield* Effect.result(dependencies.claim());
      if (Result.isFailure(result)) {
        yield* unavailable;
        return { retryAt: next, backlog: false };
      }
      const claimed = result.success;
      if (!claimed.length) return { retryAt: next, backlog: false };
      for (const push of claimed) {
        const delivered = yield* Effect.result(deliver(push));
        if (Result.isFailure(delivered)) {
          yield* unavailable;
          return { retryAt: next, backlog: false };
        }
        const due = delivered.success;
        if (due !== undefined) next = Math.min(next ?? Infinity, due);
      }
    }
    return { retryAt: next, backlog: true };
  });
}
