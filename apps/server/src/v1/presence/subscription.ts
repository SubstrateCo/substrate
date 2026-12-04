import { environment } from "../../environment";
import { presencePublication, type PresencePublication } from "./store/store";
import { RedisClient } from "bun";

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
  let client: RedisClient | undefined;
  let reconcile: ((channel: string) => Promise<void>) | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const isStopped = () => stopped;
  async function connect() {
    if (stopped) return;
    const current = new RedisClient(environment.valkeyURL, {
      autoReconnect: false,
      enableOfflineQueue: false,
      connectionTimeout: 1_000,
    });
    client = current;
    const subscribed = new Set<string>();
    let pending = Promise.resolve();
    function failed() {
      if (stopped || current !== client) return;
      client = undefined;
      reconcile = undefined;
      setAvailable(false);
      current.onclose = null;
      current.close();
      clearTimeout(retry);
      retry = setTimeout(() => void connect(), 1_000);
      retry.unref();
    }
    current.onclose = failed;
    function sync(channels: string[]) {
      const next = pending.then(async () => {
        if (stopped || client !== current) throw new Error("Presence subscription unavailable");
        for (const channel of channels) {
          const interest = interests.get(channel);
          if (interest && !subscribed.has(channel)) {
            await current.subscribe(channel, (message) => {
              try {
                const publication = presencePublication.parse(JSON.parse(message));
                const kind = publication.type === "preferences" ? "preferences" : "state";
                if (publication.userId !== interest.userId || kind !== interest.kind)
                  throw new Error("Invalid presence audience");
                void receive(publication).catch(failed);
              } catch {
                failed();
              }
            });
            subscribed.add(channel);
          } else if (!interest && subscribed.has(channel)) {
            await current.unsubscribe(channel);
            subscribed.delete(channel);
          }
        }
      });
      pending = next.catch(failed);
      return next;
    }
    try {
      await current.connect();
      reconcile = (channel) => sync([channel]);
      await sync([...interests.keys()]);
      if (!isStopped() && client === current) setAvailable(true);
    } catch {
      failed();
    }
  }
  return {
    async retain(userId: string, kind: PresenceInterestKind) {
      if (stopped) throw new Error("Presence subscription stopped");
      const channel = `${topic}:${kind}:${userId}`;
      const interest = interests.get(channel);
      if (interest) interest.count++;
      else interests.set(channel, { userId, kind, count: 1 });
      if (!reconcile) throw new Error("Presence subscription unavailable");
      await reconcile(channel);
    },
    async release(userId: string, kind: PresenceInterestKind) {
      const channel = `${topic}:${kind}:${userId}`;
      const interest = interests.get(channel);
      if (!interest) return;
      if (--interest.count === 0) interests.delete(channel);
      await reconcile?.(channel);
    },
    start() {
      setAvailable(false);
      return connect();
    },
    stop() {
      stopped = true;
      setAvailable(false);
      clearTimeout(retry);
      client?.close();
      client = undefined;
      reconcile = undefined;
      interests.clear();
    },
  };
}
