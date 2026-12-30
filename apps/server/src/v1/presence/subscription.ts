import { environment } from "../../environment";
import { type BackgroundWorkError, tryBackgroundWork } from "../../shared/background-work-error";
import { createRedisSubscription } from "../../shared/redis-subscription";
import { presencePublication, type PresencePublication } from "./store/store";
import { Effect, Semaphore } from "effect";

export type PresenceInterestKind = "state" | "preferences";
export interface PresenceInterests {
  retain(userId: string, kind: PresenceInterestKind): Promise<void>;
  release(userId: string, kind: PresenceInterestKind): Promise<void>;
}

export function createPresenceSubscription(
  topic: string,
  receive: (publication: PresencePublication) => Promise<void>,
  setAvailable: (available: boolean) => void,
) {
  const interests = new Map<
    string,
    { userId: string; kind: PresenceInterestKind; count: number }
  >();
  let stopped = false;
  let reconcile: ((channels: string[]) => Effect.Effect<void, BackgroundWorkError>) | undefined;
  const subscription = createRedisSubscription(
    environment.valkeyURL,
    "Presence",
    (available) => {
      if (!available) reconcile = undefined;
      setAvailable(available);
    },
    ({ client, fail: disconnect, ready, down }) => {
      const subscribed = new Set<string>();
      const lock = Semaphore.makeUnsafe(1);
      function fail(cause: unknown) {
        if (reconcile !== sync) return;
        reconcile = undefined;
        disconnect(cause);
      }
      function sync(channels: string[]) {
        return tryBackgroundWork(async () => {
          for (const channel of channels) {
            if (stopped || reconcile !== sync) throw new Error("Presence subscription unavailable");
            const interest = interests.get(channel);
            if (interest && !subscribed.has(channel)) {
              await client.subscribe(channel, (message) => {
                if (reconcile !== sync || !interests.has(channel)) return;
                try {
                  const publication = presencePublication.parse(JSON.parse(message));
                  if (publication.userId !== interest.userId || publication.type !== interest.kind)
                    throw new Error("Invalid presence audience");
                  void receive(publication).catch(fail);
                } catch (cause) {
                  fail(cause);
                }
              });
              subscribed.add(channel);
            } else if (!interest && subscribed.has(channel)) {
              await client.unsubscribe(channel);
              subscribed.delete(channel);
            }
          }
          if (stopped || reconcile !== sync) throw new Error("Presence subscription unavailable");
        }).pipe(
          Effect.tapError((error) => Effect.sync(() => fail(error.cause))),
          Semaphore.withPermit(lock),
        );
      }
      reconcile = sync;
      return Effect.gen(function* () {
        yield* sync([...interests.keys()]);
        ready();
        return yield* down;
      });
    },
  );

  function update(channel: string) {
    if (!reconcile) throw new Error("Presence subscription unavailable");
    return Effect.runPromise(
      reconcile([channel]).pipe(
        Effect.mapError((error) => (error.cause instanceof Error ? error.cause : error)),
      ),
    );
  }

  return {
    async retain(userId: string, kind: PresenceInterestKind) {
      if (stopped) throw new Error("Presence subscription stopped");
      const channel = `${topic}:${kind}:${userId}`;
      const interest = interests.get(channel);
      if (interest) interest.count++;
      else interests.set(channel, { userId, kind, count: 1 });
      await update(channel);
    },
    async release(userId: string, kind: PresenceInterestKind) {
      const channel = `${topic}:${kind}:${userId}`;
      const interest = interests.get(channel);
      if (!interest) return;
      if (--interest.count === 0) interests.delete(channel);
      if (reconcile) await update(channel);
    },
    start: () => subscription.start(),
    stop() {
      stopped = true;
      interests.clear();
      return subscription.stop();
    },
  };
}
