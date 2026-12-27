import { BackgroundWorkError } from "./background-work-error";
import { RedisClient } from "bun";
import { Clock, Deferred, Effect, Exit, Random, Scope } from "effect";

const reconnectBaseMs = 1_000;
const reconnectMaxMs = 30_000;
const reconnectResetAfterMs = 60_000;

interface SubscriptionAttempt {
  client: RedisClient;
  fail: (cause: unknown) => void;
  down: Effect.Effect<never, BackgroundWorkError>;
  ready: () => void;
}

export function createRedisSubscription(
  url: string,
  name: string,
  setAvailable: (available: boolean) => void,
  listen: (attempt: SubscriptionAttempt) => Effect.Effect<void, BackgroundWorkError>,
) {
  const scope = Effect.runSync(Scope.make());
  const firstReady = Promise.withResolvers<void>();
  let started = false;
  let stopped = false;
  let activeClient: RedisClient | undefined;

  const attempt = Effect.scoped(
    Effect.gen(function* () {
      const down = yield* Deferred.make<never, BackgroundWorkError>();
      const fail = (cause: unknown) =>
        Deferred.doneUnsafe(
          down,
          Exit.fail(
            new BackgroundWorkError({
              cause: cause instanceof Error ? cause : new Error(`${name} subscription failed.`),
            }),
          ),
        );
      const client = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new RedisClient(url, {
              autoReconnect: false,
              enableOfflineQueue: false,
              connectionTimeout: 1_000,
            }),
        ),
        (current) =>
          Effect.sync(() => {
            current.onclose = null;
            current.close();
            activeClient = undefined;
          }),
      );
      activeClient = client;
      client.onclose = () => fail(new Error(`${name} subscription connection closed.`));
      yield* Effect.tryPromise({
        try: () => client.connect(),
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      yield* listen({
        client,
        fail,
        down: Deferred.await(down),
        ready() {
          setAvailable(true);
          firstReady.resolve();
        },
      });
    }),
  );

  const loop = Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    let delayMs = reconnectBaseMs;
    for (;;) {
      const startedAt = clock.currentTimeMillisUnsafe();
      const exit = yield* Effect.exit(attempt);
      setAvailable(false);
      firstReady.resolve();
      if (!stopped && Exit.isFailure(exit))
        console.warn(`${name} subscription failed; reconnecting.`);
      if (clock.currentTimeMillisUnsafe() - startedAt >= reconnectResetAfterMs)
        delayMs = reconnectBaseMs;
      const jitter = yield* Random.nextBetween(0.75, 1.25);
      yield* Effect.sleep(delayMs * jitter);
      delayMs = Math.min(delayMs * 2, reconnectMaxMs);
    }
  });

  return {
    start() {
      if (started || stopped) return firstReady.promise;
      started = true;
      setAvailable(false);
      Effect.runSync(loop.pipe(Effect.forkIn(scope)));
      return firstReady.promise;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      firstReady.resolve();
      setAvailable(false);
      activeClient?.close();
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}
