import { audienceRecipients, resolveReceivers } from "@substrate/database/realtime";
import { endHeldViews, extendHeldViews, type Database } from "@substrate/database/trusted";

import { createRealtimeAuthenticator } from "../../auth/realtime/session";
import type { Auth } from "../../auth/server";
import { BackgroundWorkError } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import {
  changesPresenceVisibility,
  createPresenceRealtime,
  type PresenceRealtime,
} from "../presence/realtime";
import { createPresenceStore } from "../presence/store/store";
import { createPresenceSubscription } from "../presence/subscription";
import { createRealtimeSubscription } from "./fanout/subscription";
import { createRealtimeHub, type Change, type RealtimeHub } from "./hub";
import { createReceiverCoalescer, type ReceiverResolver } from "./receivers";
import { Clock, Effect, Exit, Scope } from "effect";

export async function dispatchRealtimeChanges(
  hub: RealtimeHub,
  presence: PresenceRealtime,
  changes: Change[],
) {
  for (const change of changes)
    if (change.domain === "presence-preferences" && change.audience[0] === "user")
      await presence.preferencesChanged(change.audience[1]);
    else if (change.domain === "presence-calls" && change.audience[0] === "user")
      await presence.callsChanged(change.audience[1]);
  await hub.publish(
    ...changes.filter(
      (change) => change.domain !== "presence-preferences" && change.domain !== "presence-calls",
    ),
  );
  const authorizationChanges = changes.filter(changesPresenceVisibility);
  if (authorizationChanges.length) await presence.reauthorize(authorizationChanges);
}

export function createRealtimeService({
  db,
  auth,
  onChanges,
}: {
  db: Database;
  auth: Auth;
  onChanges: (changes: Change[]) => void;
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
  const sharedReads = Scope.makeUnsafe();
  const presence = createPresenceRealtime(db, store, presenceSubscription, sharedReads);
  // The coalescer is scoped to the service start. Lookups before start fail at once.
  let resolveReceiver: ReceiverResolver = () =>
    Promise.reject(new Error("Receiver coalescer is not started."));
  const hub = createRealtimeHub({
    presence,
    viewing: {
      extend: (views) => extendHeldViews(db, views),
      end: (views) => endHeldViews(db, views),
    },
    authenticate: createRealtimeAuthenticator(auth.api, (identity) => resolveReceiver(identity)),
    recipients: (audience, candidates) => audienceRecipients(db, audience, candidates),
    reportFailure: () => {
      failures++;
      console.warn("Realtime operation failed; client resync required", { failures });
    },
  });
  function updateAvailability() {
    hub.setAvailable(changesAvailable && presenceAvailable && storeAvailable);
  }
  // Sweeps when the next presence deadline is due. New deadlines are at least 75 s away (a lease)
  // or user-chosen (an away status), so a 60 s backstop that rereads the earliest one finds them.
  // While the store is unavailable it retries every 5 s, so availability returns promptly.
  const sweep = Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    return yield* Effect.tryPromise({
      try: async () => {
        try {
          const next = await store.sweep();
          storeAvailable = true;
          updateAvailability();
          return next;
        } catch {
          storeAvailable = false;
          updateAvailability();
          return clock.currentTimeMillisUnsafe() + 5_000;
        }
      },
      catch: (cause) => new BackgroundWorkError({ cause }),
    });
  });
  const subscription = createRealtimeSubscription({
    receive: async (changes) => {
      onChanges(changes);
      await dispatchRealtimeChanges(hub, presence, changes);
    },
    setAvailable: (available) => {
      changesAvailable = available;
      updateAvailability();
    },
  });
  return {
    hub,
    desktopActive: (userId: string) => store.desktopActive(userId),
    presence,
    start: Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => store.close()));
      yield* Effect.addFinalizer(() => Scope.close(sharedReads, Exit.void));
      yield* Effect.addFinalizer(() => Effect.promise(() => presenceSubscription.stop()));
      yield* Effect.addFinalizer(() => Effect.promise(() => subscription.stop()));
      resolveReceiver = yield* createReceiverCoalescer((identities) =>
        resolveReceivers(db, identities),
      );
      yield* Effect.addFinalizer(() => Effect.promise(() => hub.stop()));
      yield* Effect.tryPromise({
        try: async () => {
          await presenceSubscription.start();
          await subscription.start();
        },
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      yield* createWakeLoop(sweep, { backstopMs: 60_000 });
      yield* Effect.sync(() => hub.start());
    }),
  };
}
