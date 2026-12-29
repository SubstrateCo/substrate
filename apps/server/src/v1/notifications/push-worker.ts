import type { ClaimedPush, PushDelivery, PushPersistenceError } from "@substrate/database/trusted";

import type { BatchRunResult } from "../../shared/batch-run";
import type { PushTransportError } from "./push-errors";
import { Effect } from "effect";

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

function actionFor(status: number): "gone" | "retry" | undefined {
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || status >= 500) return "retry";
  return undefined;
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
      const actions = yield* Effect.forEach(
        delivery.subscriptions,
        (subscription) =>
          dependencies.send(subscription, delivery).pipe(
            Effect.map(actionFor),
            Effect.catchTag("PushTransportError", () => Effect.succeed("retry" as const)),
          ),
        { concurrency: "unbounded" },
      );
      yield* Effect.forEach(
        delivery.subscriptions.filter((_, index) => actions[index] === "gone"),
        (subscription) => dependencies.forget(subscription.endpoint),
        { concurrency: "unbounded", discard: true },
      );
      return { retry: actions.includes("retry") };
    }).pipe(Effect.catchTag("PushPersistenceError", () => Effect.succeed({ retry: true })));
    if ("deferredUntil" in result) return result.deferredUntil;
    if (result.retry)
      yield* Effect.sync(() =>
        dependencies.reportFailure("A Web Push delivery failed; it will be retried."),
      );
    return yield* dependencies.finish(claimed, result.retry);
  });

  return Effect.suspend(() => {
    let next: number | undefined;
    return Effect.gen(function* () {
      for (let batch = 0; batch < 10; batch++) {
        const claimed = yield* dependencies.claim();
        if (!claimed.length) return { retryAt: next, backlog: false };
        for (const push of claimed) {
          const due = yield* deliver(push);
          if (due !== undefined) next = Math.min(next ?? Infinity, due);
        }
      }
      return { retryAt: next, backlog: true };
    }).pipe(Effect.catch(() => unavailable.pipe(Effect.as({ retryAt: next, backlog: false }))));
  });
}
