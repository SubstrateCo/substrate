import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { OutboxBatch, RealtimeChange } from "@substrate/database/trusted";

import { environment } from "../../../environment";
import { BackgroundWorkError } from "../../../shared/background-work-error";
import { RedisClient } from "bun";
import { Clock, Effect, Latch, Queue } from "effect";

export interface OutboxStore {
  record: (hints: RealtimeHint[]) => Promise<void>;
  /** Queues a published row for the batched delete. Never waits for the delete. */
  finish: (id: string) => void;
  /** Asks the relay to deliver a batch that failed to publish once it is due. */
  retry: () => void;
}

/**
 * Deletes published outbox rows together: the rows that finish within `delayMs` leave in one
 * statement. `finish` only queues, so publishing never waits for the delete. The relay claims a
 * row no sooner than 10 seconds after its commit, so keep `delayMs` far below that. A row whose
 * delete fails, or is still queued when the process stops, stays for the relay. Closing the scope
 * flushes what is queued.
 */
export const createOutboxFinisher = Effect.fn("createOutboxFinisher")(function* (
  finish: (ids: string[]) => Promise<void>,
  delayMs = 50,
) {
  const clock = yield* Clock.Clock;
  const queue = yield* Queue.unbounded<string | Latch.Latch>();
  const flush = Effect.gen(function* () {
    // Each marker acknowledges only the deletes queued before it.
    const done = yield* Latch.make();
    Queue.offerUnsafe(queue, done);
    yield* done.await;
  });
  const loop = Effect.gen(function* () {
    for (;;) {
      const first = yield* Queue.take(queue);
      if (Latch.isLatch(first)) {
        yield* Latch.open(first);
        continue;
      }
      const batch = [first];
      let marker: Latch.Latch | undefined;
      const deadline = clock.currentTimeMillisUnsafe() + delayMs;
      for (;;) {
        const remaining = deadline - clock.currentTimeMillisUnsafe();
        if (remaining <= 0) break;
        const event = yield* Effect.raceFirst(
          Queue.take(queue),
          Effect.sleep(remaining).pipe(Effect.as(undefined)),
        );
        if (event === undefined) break;
        if (Latch.isLatch(event)) {
          marker = event;
          break;
        }
        batch.push(event);
      }
      yield* Effect.tryPromise({
        try: () => finish(batch),
        catch: (cause) => new BackgroundWorkError({ cause }),
      }).pipe(
        Effect.catch(() => Effect.void),
        Effect.uninterruptible,
      );
      if (marker) yield* Latch.open(marker);
    }
  });
  yield* Effect.forkScoped(loop);
  yield* Effect.addFinalizer(() =>
    flush.pipe(
      Effect.timeout("5 seconds"),
      Effect.catch(() => Effect.void),
    ),
  );
  return {
    finish(this: void, id: string) {
      Queue.offerUnsafe(queue, id);
    },
    flush,
  };
});

export function createRefreshPublisher(
  send: (message: string) => Promise<void>,
  reportFailure: (message: string) => void,
  outbox: OutboxStore,
) {
  return async (hints: RealtimeHint[] | Promise<RealtimeHint[]>, stored?: OutboxBatch) => {
    let changes: RealtimeChange[];
    let message: string;
    try {
      changes =
        stored?.changes ?? (await hints).map((hint) => ({ ...hint, id: crypto.randomUUID() }));
      if (!changes.length) return;
      message = JSON.stringify(changes);
    } catch {
      reportFailure("Realtime hint preparation failed.");
      return;
    }
    try {
      await send(message);
    } catch {
      reportFailure("Realtime publish failed.");
      if (!stored) {
        try {
          await outbox.record(changes);
        } catch {
          reportFailure("Realtime outbox write failed; relay retry is unconfirmed.");
          // The insert may have committed. Retry only the original notification once.
          try {
            await send(message);
          } catch {
            reportFailure("Realtime delivery could not be confirmed.");
          }
          return;
        }
      }
      outbox.retry();
      return;
    }
    if (stored) {
      try {
        outbox.finish(stored.id);
      } catch {
        // The row stays in the outbox for the relay.
      }
    }
  };
}

const redisPublishTimeoutMs = 1_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function createRedisTransport(
  createClient: () => Pick<RedisClient, "connected" | "connect" | "publish" | "close"> = () =>
    new RedisClient(environment.valkeyURL, {
      enableOfflineQueue: false,
      autoReconnect: false,
      connectionTimeout: redisPublishTimeoutMs,
    }),
  timeoutMs = redisPublishTimeoutMs,
) {
  let current:
    | {
        client: Pick<RedisClient, "connected" | "connect" | "publish" | "close">;
        ready: Promise<void>;
        closed: boolean;
      }
    | undefined;
  let closed = false;
  function drop(target = current) {
    if (target === current) current = undefined;
    if (target && !target.closed) {
      target.closed = true;
      target.client.close();
    }
  }
  async function send(message: string) {
    if (closed) throw new Error("The realtime publisher is closed.");
    if (!current || current.closed) {
      const client = createClient();
      const ready = client.connected ? Promise.resolve() : client.connect();
      current = { client, ready, closed: false };
    }
    const active = current;
    try {
      await withTimeout(
        (async () => {
          await active.ready;
          if (active.closed) throw new Error("The realtime publisher connection closed.");
          await active.client.publish(environment.realtimeChannel, message);
        })(),
        timeoutMs,
        "Realtime publish deadline exceeded.",
      );
    } catch (error) {
      drop(active);
      throw error;
    }
  }
  function close() {
    closed = true;
    drop();
  }
  return { send, close };
}

export function createRedisPublisher(outbox: OutboxStore) {
  const transport = createRedisTransport();
  const publish = createRefreshPublisher(
    transport.send,
    (message) => console.warn(message),
    outbox,
  );
  return { ...transport, publish };
}
