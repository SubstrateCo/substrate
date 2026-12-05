import {
  claimPushes,
  finishPush,
  forgetPushSubscription,
  loadPushDelivery,
  queueAgentPushes,
  type Database,
} from "@substrate/database/trusted";

import { PushWorker } from "./push-worker";
import { createHash } from "node:crypto";
import { sendNotification, WebPushError } from "web-push";

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** A push service keeps only the newest undelivered push of one topic. */
const topicOf = (tag: string) => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

export function createPush(deps: { db: Database; config: PushConfig; webURL: string }) {
  const { db, config, webURL } = deps;
  const vapidDetails = {
    subject: config.subject,
    publicKey: config.publicKey,
    privateKey: config.privateKey,
  };
  const worker = new PushWorker({
    claim: () => claimPushes(db),
    load: (claimed) => loadPushDelivery(db, claimed, webURL),
    async send(subscription, delivery) {
      try {
        const response = await sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          JSON.stringify(delivery.payload),
          {
            vapidDetails,
            TTL: 60 * 60,
            urgency: delivery.urgency,
            topic: topicOf(delivery.payload.tag),
            timeout: 10_000,
          },
        );
        return response.statusCode;
      } catch (error) {
        if (error instanceof WebPushError) return error.statusCode;
        throw error;
      }
    },
    forget: (endpoint) => forgetPushSubscription(db, endpoint),
    finish: (claimed, retry) => finishPush(db, claimed, retry),
    reportFailure: (message) => console.warn(message),
  });

  /** Queues pushes for the owners' new agent items after their agent work changed. */
  function queueAgentWork(userIds: string[]) {
    void queueAgentPushes(db, userIds)
      .then((queued) => {
        if (queued) worker.trigger();
      })
      .catch(() => console.warn("Agent Web Push alerts could not be queued."));
  }

  function start() {
    worker.trigger();
    const timer = setInterval(() => worker.trigger(), 30_000);
    timer.unref();
    return async () => {
      clearInterval(timer);
      await worker.idle();
    };
  }
  return { worker, start, queueAgentWork };
}
