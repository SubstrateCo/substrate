import { environment } from "../../environment";
import { createRedisSubscription } from "../../shared/redis-subscription";
import { presencePublication, type PresencePublication } from "./store/store";
import { Effect } from "effect";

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
  let reconcile: ((channels: string[]) => Promise<void>) | undefined;
  const subscription = createRedisSubscription(
    environment.valkeyURL,
    "Presence",
    (available) => {
      if (!available) reconcile = undefined;
      setAvailable(available);
    },
    ({ client, fail, ready, down }) => {
      const subscribed = new Set<string>();
      let pending: Promise<void> = Promise.resolve();
      function sync(channels: string[]) {
        const next = pending.then(async () => {
          if (stopped || reconcile !== sync) throw new Error("Presence subscription unavailable");
          for (const channel of channels) {
            const interest = interests.get(channel);
            if (interest && !subscribed.has(channel)) {
              await client.subscribe(channel, (message) => {
                try {
                  const publication = presencePublication.parse(JSON.parse(message));
                  const kind = publication.type === "preferences" ? "preferences" : "state";
                  if (publication.userId !== interest.userId || kind !== interest.kind)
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
        });
        pending = next.catch(fail);
        return next;
      }
      reconcile = sync;
      return Effect.gen(function* () {
        yield* Effect.promise(() => sync([...interests.keys()]));
        ready();
        return yield* down;
      });
    },
  );

  return {
    async retain(userId: string, kind: PresenceInterestKind) {
      if (stopped) throw new Error("Presence subscription stopped");
      const channel = `${topic}:${kind}:${userId}`;
      const interest = interests.get(channel);
      if (interest) interest.count++;
      else interests.set(channel, { userId, kind, count: 1 });
      if (!reconcile) throw new Error("Presence subscription unavailable");
      await reconcile([channel]);
    },
    async release(userId: string, kind: PresenceInterestKind) {
      const channel = `${topic}:${kind}:${userId}`;
      const interest = interests.get(channel);
      if (!interest) return;
      if (--interest.count === 0) interests.delete(channel);
      await reconcile?.([channel]);
    },
    start: () => subscription.start(),
    stop() {
      stopped = true;
      interests.clear();
      return subscription.stop();
    },
  };
}
