import type { RealtimeReceiver, ReceiverIdentity } from "@substrate/database/realtime";

import { Deferred, Effect, Fiber, Option, Queue, Result, Schema, Scope } from "effect";

export class ReceiverBatchError extends Schema.TaggedError<
  ReceiverBatchError,
  { readonly brand: unique symbol }
>()("ReceiverBatchError", { cause: Schema.Defect() }) {}

export type ReceiverResolver = (identity: ReceiverIdentity) => Promise<RealtimeReceiver | null>;

interface Lookup {
  identity: ReceiverIdentity;
  deferred: Deferred.Deferred<RealtimeReceiver | null, ReceiverBatchError>;
}

/**
 * Batches concurrent receiver lookups into one statement. The worker drains every lookup
 * queued in the same turn, up to `maxBatch`. A failed or malformed batch rejects every
 * lookup in it; later batches recover.
 */
export const createReceiverCoalescer = Effect.fn("createReceiverCoalescer")(function* (
  resolveMany: (identities: ReceiverIdentity[]) => Promise<(RealtimeReceiver | null)[]>,
  maxBatch = 100,
) {
  const scope = yield* Effect.scope;
  const context = yield* Effect.context<Scope.Scope>();
  const queue = yield* Queue.unbounded<Lookup>();
  const worker = Effect.gen(function* () {
    for (;;) {
      const batch: Lookup[] = [yield* Queue.take(queue)];
      while (batch.length < maxBatch) {
        const next = yield* Queue.poll(queue);
        if (Option.isNone(next)) break;
        batch.push(next.value);
      }
      const settled = yield* Effect.result(
        Effect.tryPromise({
          try: () => resolveMany(batch.map((lookup) => lookup.identity)),
          catch: (cause) => new ReceiverBatchError({ cause }),
        }),
      );
      if (Result.isSuccess(settled) && settled.success.length === batch.length) {
        for (const [index, lookup] of batch.entries())
          yield* Deferred.succeed(lookup.deferred, settled.success[index] ?? null);
      } else {
        const error = Result.isFailure(settled)
          ? settled.failure
          : new ReceiverBatchError({ cause: new Error("Receiver batch result mismatch") });
        for (const lookup of batch) yield* Deferred.fail(lookup.deferred, error);
      }
    }
  });
  yield* worker.pipe(Effect.forkScoped);
  // Reject new lookups before interrupting the scoped fiber.
  yield* Effect.addFinalizer(() => Queue.shutdown(queue));
  // Promise entry point for the authenticator. The lookup runs in the construction scope,
  // so closing the scope rejects lookups still in flight instead of leaving them hanging.
  return (identity: ReceiverIdentity): Promise<RealtimeReceiver | null> =>
    Effect.runPromiseWith(context)(
      Effect.gen(function* () {
        const deferred = yield* Deferred.make<RealtimeReceiver | null, ReceiverBatchError>();
        yield* Queue.offer(queue, {
          identity: { userId: identity.userId, organizationId: identity.organizationId },
          deferred,
        });
        return yield* Deferred.await(deferred);
      }).pipe(Effect.forkIn(scope), Effect.flatMap(Fiber.join)),
    );
});
