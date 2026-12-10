import type { PushDelivery } from "@substrate/database/trusted";

import type { PushConfig } from "./push";
import { PushTransportError } from "./push-errors";
import { Effect } from "effect";
import { createHash } from "node:crypto";
import { sendNotification, WebPushError } from "web-push";

/** A push service keeps only the newest undelivered push of one topic. */
const topicOf = (tag: string) => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

export function createPushSender(config: PushConfig, send = sendNotification) {
  return (subscription: PushDelivery["subscriptions"][number], delivery: PushDelivery) =>
    Effect.tryPromise({
      try: () =>
        send(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          JSON.stringify(delivery.payload),
          {
            vapidDetails: config,
            TTL: 60 * 60,
            urgency: delivery.urgency,
            topic: topicOf(delivery.payload.tag),
            timeout: 10_000,
          },
        ),
      catch: (cause) => {
        if (cause instanceof TypeError || cause instanceof ReferenceError) throw cause;
        return new PushTransportError({ cause });
      },
    }).pipe(
      Effect.map((response) => response.statusCode),
      Effect.catchTag("PushTransportError", (error) =>
        error.cause instanceof WebPushError
          ? Effect.succeed(error.cause.statusCode)
          : Effect.fail(error),
      ),
    );
}
