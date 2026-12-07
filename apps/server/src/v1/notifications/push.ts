import {
  claimPushes,
  finishPush,
  forgetNativePushDevice,
  forgetPushSubscription,
  loadPushDelivery,
  pushRetryDelayMs,
  queueAgentPushes,
  type Database,
} from "@substrate/database/trusted";

import { createWorkerLoop, systemTimers, type Timers } from "../../shared/wake-loop";
import {
  createExpoPush,
  expoMessage,
  topicOf,
  type ExpoFetch,
  type ExpoPushConfig,
} from "./expo-push";
import { PushWorker } from "./push-worker";
import { sendNotification, WebPushError } from "web-push";

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Native delivery through the Expo Push Service. */
export type NativePushConfig = { provider: "expo" } & ExpoPushConfig;

/** Finds pushes whose wake a crash lost, and attempts a crash left claimed. */
const pushBackstopMs = 5 * 60_000;

/**
 * Sends Web Push when `config` is set and native pushes when `native` is set. Targets of a kind
 * this server cannot send to are never read.
 */
export function createPush(deps: {
  db: Database;
  config?: PushConfig;
  native?: NativePushConfig;
  webURL: string;
  timers?: Timers;
  fetch?: ExpoFetch;
}) {
  const { db, config, native, webURL, timers = systemTimers } = deps;
  const channels = { web: Boolean(config), native: Boolean(native) };
  const vapidDetails = config && {
    subject: config.subject,
    publicKey: config.publicKey,
    privateKey: config.privateKey,
  };
  const expo =
    native &&
    createExpoPush({
      config: native,
      forget: (token) => forgetNativePushDevice(db, "expo", token),
      now: () => timers.now(),
      fetch: deps.fetch,
    });
  // Set when a run stopped at its batch limit with pushes still claimed: more may wait.
  let backlog = false;
  const worker = new PushWorker({
    async claim() {
      backlog = false;
      const claimed = await claimPushes(db);
      backlog = claimed.length > 0;
      return claimed;
    },
    load: (claimed) => loadPushDelivery(db, claimed, webURL, channels),
    sendWeb: vapidDetails
      ? async (subscription, delivery) => {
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
        }
      : undefined,
    sendNative: expo
      ? (pushes) => expo.send(pushes.map(({ target, delivery }) => expoMessage(target, delivery)))
      : undefined,
    forget: (target) =>
      target.kind === "web"
        ? forgetPushSubscription(db, target.endpoint)
        : forgetNativePushDevice(db, target.provider, target.token),
    async finish(claimed, retry) {
      await finishPush(db, claimed, retry);
      // A failed attempt is retried when its backoff ends.
      const delay = retry ? pushRetryDelayMs(claimed.attempt) : null;
      if (delay !== null) loop.wake(timers.now() + delay);
    },
    reportFailure: (message) => console.warn(message),
    now: () => timers.now(),
  });
  // A new notification wakes the worker as its write commits; failed pushes wake it at their
  // retry, and sent native pushes wake it when their receipts are due.
  const loop = createWorkerLoop(
    worker,
    async () => {
      const receipts = await expo?.checkReceipts().catch(() => {
        console.warn("Expo push receipts could not be read.");
        return undefined;
      });
      if (backlog) return timers.now();
      return receipts;
    },
    { backstopMs: pushBackstopMs, timers },
  );

  /** Queues pushes for the owners' new agent items after their agent work changed. */
  function queueAgentWork(userIds: string[]) {
    void queueAgentPushes(db, userIds, channels)
      .then((queued) => {
        if (queued) loop.wake();
      })
      .catch(() => console.warn("Agent push alerts could not be queued."));
  }

  return { start: loop.start, trigger: () => loop.wake(), idle: loop.idle, queueAgentWork };
}
