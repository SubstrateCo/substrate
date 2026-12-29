import { presenceReconnectGraceMs } from "@substrate/contracts/presence";
import { audienceRecipients, resolveReceivers } from "@substrate/database/realtime";
import {
  createDevicePlatformRepository,
  endHeldViews,
  extendHeldViews,
  type Database,
} from "@substrate/database/trusted";

import { createRealtimeAuthenticator } from "../../auth/realtime/session";
import type { Auth } from "../../auth/server";
import { BackgroundWorkError } from "../../shared/background-work-error";
import { deviceBearerToken, deviceRuntimeEpoch } from "../../shared/scope/device-bearer";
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
  await hub.publish(...changes.filter((change) => change.domain !== "presence-preferences"));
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
  let scheduleExpiry: Effect.Effect<void> = Effect.void;
  const presence = createPresenceRealtime(
    db,
    store,
    presenceSubscription,
    sharedReads,
    Effect.suspend(() => scheduleExpiry),
  );
  // The coalescer is scoped to the service start. Lookups before start fail at once.
  let resolveReceiver: ReceiverResolver = () =>
    Promise.reject(new Error("Receiver coalescer is not started."));
  const hub = createRealtimeHub({
    presence,
    viewing: {
      extend: (views) => extendHeldViews(db, views),
      end: (views) => endHeldViews(db, views),
    },
    authenticate: createRealtimeAuthenticator(
      auth.api,
      (identity) => resolveReceiver(identity),
      async (headers, organizationId) => {
        try {
          const repository = createDevicePlatformRepository(db);
          const token = deviceBearerToken(headers);
          if (!token) return null;
          const principal = await repository.authenticate(token);
          const epoch = deviceRuntimeEpoch(headers);
          if (epoch !== undefined && epoch !== principal.runtimeEpoch) return null;
          const organizationIds = await repository.organizations(principal.id);
          if (organizationId && !organizationIds.includes(organizationId)) return null;
          return {
            userId: principal.userId,
            deviceId: principal.id,
            organizationIds,
            expiresAt: principal.accessExpiresAt.getTime(),
          };
        } catch {
          return null;
        }
      },
    ),
    recipients: (audience, candidates) => audienceRecipients(db, audience, candidates),
    reportFailure: () => {
      failures++;
      console.warn("Realtime operation failed; client resync required", { failures });
    },
  });
  function updateAvailability() {
    hub.setAvailable(changesAvailable && presenceAvailable && storeAvailable);
  }
  // Lost connections wake the sweep earlier than the normal lease backstop.
  // While the store is unavailable it retries every 5 s, so availability returns promptly.
  const sweep = Effect.tryPromise({
    try: () => store.sweep(),
    catch: (cause) => new BackgroundWorkError({ cause }),
  }).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        storeAvailable = true;
        updateAvailability();
      }),
    ),
    Effect.catch(() =>
      Effect.gen(function* () {
        storeAvailable = false;
        updateAvailability();
        return (yield* Clock.currentTimeMillis) + 5_000;
      }),
    ),
  );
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
      const loop = yield* createWakeLoop(sweep, { backstopMs: 60_000 });
      const clock = yield* Clock.Clock;
      scheduleExpiry = Effect.suspend(() =>
        loop.wake(clock.currentTimeMillisUnsafe() + presenceReconnectGraceMs),
      );
      yield* Effect.sync(() => hub.start());
    }),
  };
}
