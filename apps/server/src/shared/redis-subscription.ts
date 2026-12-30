import { BackgroundWorkError, tryBackgroundWork } from "./background-work-error";
import { RedisClient } from "bun";
import { Deferred, Duration, Effect, Exit, Latch, Random, Schedule, Scope } from "effect";

const reconnectBaseMs = 1_000;
const reconnectMaxMs = 30_000;
const reconnectResetAfterMs = 60_000;

export const redisReconnectSchedule = Schedule.fromStep(
  Effect.sync(() => {
    let delayMs = reconnectBaseMs;
    return (_now: number, elapsed: Duration.Duration) =>
      Effect.map(Random.nextBetween(0.75, 1.25), (jitter): [number, Duration.Duration] => {
        if (Duration.toMillis(elapsed) >= reconnectResetAfterMs) delayMs = reconnectBaseMs;
        const base = delayMs;
        delayMs = Math.min(base * 2, reconnectMaxMs);
        return [base, Duration.millis(base * jitter)];
      });
  }),
);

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
  const firstReady = Latch.makeUnsafe();
  let starting: Promise<void> | undefined;
  let stopped = false;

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
      let released = false;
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
            released = true;
            current.onclose = null;
            current.close();
          }),
      );
      client.onclose = () => fail(new Error(`${name} subscription connection closed.`));
      yield* tryBackgroundWork(() => client.connect());
      yield* listen({
        client,
        fail,
        down: Deferred.await(down),
        ready() {
          if (stopped || released || Deferred.isDoneUnsafe(down)) return;
          setAvailable(true);
          firstReady.openUnsafe();
        },
      });
    }),
  );

  const loop = Effect.gen(function* () {
    const [elapsed, exit] = yield* Effect.timed(Effect.exit(attempt));
    setAvailable(false);
    firstReady.openUnsafe();
    if (!stopped && Exit.isFailure(exit))
      console.warn(`${name} subscription failed; reconnecting.`);
    return elapsed;
  }).pipe(Effect.repeat(redisReconnectSchedule));

  return {
    start() {
      if (starting) return starting;
      starting = Effect.runPromise(firstReady.await);
      if (stopped) return starting;
      setAvailable(false);
      Effect.runSync(loop.pipe(Effect.forkIn(scope)));
      return starting;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      firstReady.openUnsafe();
      setAvailable(false);
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}
