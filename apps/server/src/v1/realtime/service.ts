import { audienceRecipients, resolveReceivers } from "@substrate/database/realtime";
import type { Database } from "@substrate/database/trusted";

import { createRealtimeAuthenticator } from "../../auth/realtime/session";
import type { Auth } from "../../auth/server";
import { createPresenceRealtime, type PresenceRealtime } from "../presence/realtime";
import { createPresenceStore } from "../presence/store/store";
import { createPresenceSubscription } from "../presence/subscription";
import { createRealtimeSubscription } from "./fanout/subscription";
import { createRealtimeHub, type Change, type RealtimeHub } from "./hub";
import { coalesceReceivers } from "./receivers";

export async function dispatchRealtimeChanges(
  hub: RealtimeHub,
  presence: PresenceRealtime,
  changes: Change[],
) {
  for (const change of changes)
    if (change.domain === "presence-preferences" && change.audience[0] === "user")
      await presence.preferencesChanged(change.audience[1]);
  await hub.publish(...changes.filter((change) => change.domain !== "presence-preferences"));
  const authorizationChanges = changes.filter((change) =>
    ["access", "organization", "session"].includes(change.domain),
  );
  if (authorizationChanges.length) await presence.reauthorize(authorizationChanges);
}

export function createRealtimeService({
  db,
  auth,
  onChanges,
}: {
  db: Database;
  auth: Auth;
  onChanges?: (changes: Change[]) => void;
}) {
  let failures = 0;
  const store = createPresenceStore();
  let changesAvailable = false;
  let presenceAvailable = false;
  let storeAvailable = true;
  const presenceSubscription = createPresenceSubscription(
    store.topic,
    (publication) => presence.receive(publication),
    (available) => {
      presenceAvailable = available;
      updateAvailability();
    },
  );
  const presence = createPresenceRealtime(db, store, presenceSubscription);
  const hub = createRealtimeHub({
    presence,
    authenticate: createRealtimeAuthenticator(
      auth.api,
      coalesceReceivers((identities) => resolveReceivers(db, identities)),
    ),
    recipients: (audience) => audienceRecipients(db, audience),
    reportFailure: () => {
      failures++;
      console.warn("Realtime operation failed; client resync required", { failures });
    },
  });
  function updateAvailability() {
    hub.setAvailable(changesAvailable && presenceAvailable && storeAvailable);
  }
  let sweeping = false;
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      await store.sweep();
      storeAvailable = true;
      updateAvailability();
    } catch {
      storeAvailable = false;
      updateAvailability();
    } finally {
      sweeping = false;
    }
  }
  const subscription = createRealtimeSubscription({
    receive: async (changes) => {
      onChanges?.(changes);
      await dispatchRealtimeChanges(hub, presence, changes);
    },
    setAvailable: (available) => {
      changesAvailable = available;
      updateAvailability();
    },
  });
  return {
    hub,
    presence,
    async start() {
      await presenceSubscription.start();
      await subscription.start();
      sweepTimer = setInterval(() => void sweep(), 5_000);
      sweepTimer.unref();
      hub.start();
    },
    stop() {
      clearInterval(sweepTimer);
      presenceSubscription.stop();
      subscription.stop();
      hub.stop();
      store.close();
    },
  };
}
