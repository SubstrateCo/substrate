import {
  claimPushes,
  finishPush,
  forgetPushSubscription,
  loadPushDelivery,
  pushRetryDelayMs,
  queueAgentPushes,
  type Database,
} from "@substrate/database/trusted";

import { createWorkerLoop, systemTimers, type Timers } from "../../shared/wake-loop";
import { PushWorker } from "./push-worker";
import { createHash } from "node:crypto";
import { sendNotification, WebPushError } from "web-push";

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Finds pushes whose wake a crash lost, and attempts a crash left claimed. */
const pushBackstopMs = 5 * 60_000;

/** A push service keeps only the newest undelivered push of one topic. */
const topicOf = (tag: string) => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

export function createPush(deps: {
  db: Database;
  config: PushConfig;
  webURL: string;
  timers?: Timers;
}) {
  const { db, config, webURL, timers = systemTimers } = deps;
  const vapidDetails = {
    subject: config.subject,
    publicKey: config.publicKey,
    privateKey: config.privateKey,
  };
  // Set when a run stopped at its batch limit with pushes still claimed: more may wait.
  let backlog = false;
  const worker = new PushWorker({
    async claim() {
      backlog = false;
      const claimed = await claimPushes(db);
      backlog = claimed.length > 0;
      return claimed;
    },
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
    async finish(claimed, retry) {
      await finishPush(db, claimed, retry);
      // A failed attempt is retried when its backoff ends.
      const delay = retry ? pushRetryDelayMs(claimed.attempt) : null;
      if (delay !== null) loop.wake(timers.now() + delay);
    },
    reportFailure: (message) => console.warn(message),
  });
  // A new notification wakes the worker as its write commits; failed pushes wake it at their retry.
  const loop = createWorkerLoop(worker, () => (backlog ? timers.now() : undefined), {
    backstopMs: pushBackstopMs,
    timers,
  });

  /** Queues pushes for the owners' new agent items after their agent work changed. */
  function queueAgentWork(userIds: string[]) {
    void queueAgentPushes(db, userIds)
      .then((queued) => {
        if (queued) loop.wake();
      })
      .catch(() => console.warn("Agent Web Push alerts could not be queued."));
  }

  return { start: loop.start, trigger: () => loop.wake(), idle: loop.idle, queueAgentWork };
}
