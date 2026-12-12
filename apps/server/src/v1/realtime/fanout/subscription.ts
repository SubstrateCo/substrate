import { realtimeAudience, realtimeDetail, realtimeDomain } from "@substrate/contracts/realtime";

import { environment } from "../../../environment";
import { BackgroundWorkError } from "../../../shared/background-work-error";
import type { Change } from "../hub";
import { RedisClient } from "bun";
import { Clock, Deferred, Effect, Exit, Queue, Random, Scope } from "effect";
import { z } from "zod";

const changes = z.array(
  z.object({
    id: z.uuid(),
    audience: realtimeAudience,
    domain: realtimeDomain,
    ...realtimeDetail,
  }),
);

/** Reconnect delay doubles from this base to the cap. A connection that lived a minute resets it. */
const reconnectBaseMs = 1_000;
const reconnectMaxMs = 30_000;
const reconnectResetAfterMs = 60_000;

export function createRealtimeSubscription({
  receive,
  setAvailable,
  url = environment.valkeyURL,
  topic = environment.realtimeChannel,
}: {
  receive: (changes: Change[]) => Promise<void>;
  setAvailable: (available: boolean) => void;
  url?: string;
  topic?: string;
}) {
  const scope = Effect.runSync(Scope.make());
  const firstReady = Promise.withResolvers<void>();
  let started = false;
  let stopped = false;
  let activeClient: RedisClient | undefined;

  // One connection. Messages queue in arrival order; a parse failure, a receive failure,
  // or a closed socket ends the attempt, and the scoped client closes with it.
  const attempt = Effect.scoped(
    Effect.gen(function* () {
      const down = yield* Deferred.make<void, BackgroundWorkError>();
      const queue = yield* Queue.unbounded<Change[]>();
      const fail = (cause: unknown) =>
        Deferred.doneUnsafe(
          down,
          Exit.fail(
            new BackgroundWorkError({
              cause: cause instanceof Error ? cause : new Error("Realtime subscription failed."),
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
            if (activeClient === current) activeClient = undefined;
          }),
      );
      activeClient = client;
      client.onclose = () => fail(new Error("Realtime subscription connection closed."));
      yield* Effect.tryPromise({
        try: () => client.connect(),
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      yield* Effect.tryPromise({
        try: () =>
          client.subscribe(topic, (message) => {
            try {
              Queue.offerUnsafe(queue, changes.parse(JSON.parse(message)));
            } catch (cause) {
              fail(cause);
            }
          }),
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      setAvailable(true);
      firstReady.resolve();
      // The down Deferred only ever fails in `fail` above. Its success value never arrives,
      // so the empty batch here only satisfies the race type.
      const downBatch: Change[] = [];
      for (;;) {
        const batch = yield* Effect.raceFirst(
          Queue.take(queue),
          Deferred.await(down).pipe(Effect.as(downBatch)),
        );
        yield* Effect.tryPromise({
          try: () => receive(batch),
          catch: (cause) => new BackgroundWorkError({ cause }),
        });
      }
    }),
  );

  const loop = Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    let delayMs = reconnectBaseMs;
    for (;;) {
      const startedAt = clock.currentTimeMillisUnsafe();
      yield* Effect.exit(attempt);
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
      setAvailable(false);
      activeClient?.close();
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}
