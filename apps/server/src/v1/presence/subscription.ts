import { environment } from "../../environment";
import { BackgroundWorkError } from "../../shared/background-work-error";
import { presencePublication, type PresencePublication } from "./store/store";
import { RedisClient } from "bun";
import { Clock, Deferred, Effect, Exit, Random, Scope } from "effect";

export type PresenceInterestKind = "state" | "preferences";
export interface PresenceInterests {
  retain(userId: string, kind: PresenceInterestKind): Promise<void>;
  release(userId: string, kind: PresenceInterestKind): Promise<void>;
}

/** Reconnect delay doubles from this base to the cap. A connection that lived a minute resets it. */
const reconnectBaseMs = 1_000;
const reconnectMaxMs = 30_000;
const reconnectResetAfterMs = 60_000;

export function createPresenceSubscription(
  topic: string,
  receive: (publication: PresencePublication) => Promise<void>,
  setAvailable: (available: boolean) => void,
) {
  const scope = Effect.runSync(Scope.make());
  const firstReady = Promise.withResolvers<void>();
  const interests = new Map<
    string,
    { userId: string; kind: PresenceInterestKind; count: number }
  >();
  let started = false;
  let stopped = false;
  let activeClient: RedisClient | undefined;
  let reconcile: ((channel: string) => Promise<void>) | undefined;

  // One connection. Channel syncs run one at a time on the pending chain. A closed socket,
  // a bad publication, or a failed receive ends the attempt; the scoped client closes with
  // it, and the next attempt resubscribes every retained interest.
  const attempt = Effect.scoped(
    Effect.gen(function* () {
      const down = yield* Deferred.make<void, BackgroundWorkError>();
      const fail = (cause: unknown) =>
        Deferred.doneUnsafe(
          down,
          Exit.fail(
            new BackgroundWorkError({
              cause: cause instanceof Error ? cause : new Error("Presence subscription failed."),
            }),
          ),
        );
      const client = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new RedisClient(environment.valkeyURL, {
              autoReconnect: false,
              enableOfflineQueue: false,
              connectionTimeout: 1_000,
            }),
        ),
        (current) =>
          Effect.sync(() => {
            current.onclose = null;
            current.close();
            if (activeClient === current) activeClient = undefined;
            if (activeClient === undefined) reconcile = undefined;
          }),
      );
      activeClient = client;
      const subscribed = new Set<string>();
      let pending: Promise<void> = Promise.resolve();
      client.onclose = () => fail(new Error("Presence subscription connection closed."));
      function sync(channels: string[]) {
        const next = pending.then(async () => {
          if (stopped || activeClient !== client)
            throw new Error("Presence subscription unavailable");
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
        pending = next.catch((cause) => {
          fail(cause);
        });
        return next;
      }
      yield* Effect.tryPromise({
        try: () => client.connect(),
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      reconcile = (channel) => sync([channel]);
      yield* Effect.promise(() => sync([...interests.keys()]));
      setAvailable(true);
      firstReady.resolve();
      yield* Deferred.await(down);
    }),
  );

  const loop = Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    let delayMs = reconnectBaseMs;
    for (;;) {
      const startedAt = clock.currentTimeMillisUnsafe();
      yield* Effect.exit(attempt);
      reconcile = undefined;
      activeClient = undefined;
      setAvailable(false);
      firstReady.resolve();
      if (clock.currentTimeMillisUnsafe() - startedAt >= reconnectResetAfterMs)
        delayMs = reconnectBaseMs;
      const jitter = yield* Random.nextBetween(0.75, 1.25);
      yield* Effect.sleep(delayMs * jitter);
      delayMs = Math.min(delayMs * 2, reconnectMaxMs);
    }
  });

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
      if (started || stopped) return firstReady.promise;
      started = true;
      setAvailable(false);
      Effect.runSync(loop.pipe(Effect.forkIn(scope)));
      return firstReady.promise;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      setAvailable(false);
      reconcile = undefined;
      interests.clear();
      activeClient?.close();
      activeClient = undefined;
      void Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}
