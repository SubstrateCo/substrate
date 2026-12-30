import type { RealtimeReceiver, ReceiverIdentity } from "@substrate/database/realtime";

import { Effect, Exit, Fiber, Request, RequestResolver, Schema, Scope, Semaphore } from "effect";

export class ReceiverBatchError extends Schema.TaggedError<
  ReceiverBatchError,
  { readonly brand: unique symbol }
>()("ReceiverBatchError", { cause: Schema.Defect() }) {}

export type ReceiverResolver = (identity: ReceiverIdentity) => Promise<RealtimeReceiver | null>;

class Lookup extends Request.Class<
  { readonly identity: ReceiverIdentity },
  RealtimeReceiver | null,
  ReceiverBatchError
> {}

/**
 * Batch same-turn lookups across Promise callers. Validate the whole batch before
 * completing any request so a malformed result rejects every lookup in it.
 */
export const createReceiverCoalescer = Effect.fn("createReceiverCoalescer")(function* (
  resolveMany: (identities: ReceiverIdentity[]) => Promise<(RealtimeReceiver | null)[]>,
  maxBatch = 100,
) {
  const scope = yield* Effect.scope;
  const context = yield* Effect.context<Scope.Scope>();
  const serial = yield* Semaphore.make(1);
  // Resolver batches run independently of their callers. Scope both so queued
  // queries cannot start after shutdown and pending callers reject immediately.
  const resolver = RequestResolver.make<Lookup>(
    Effect.fnUntraced(
      function* (entries: Request.Entry<Lookup>[]) {
        const results = yield* Effect.tryPromise({
          try: () => resolveMany(entries.map((entry) => entry.request.identity)),
          catch: (cause) => new ReceiverBatchError({ cause }),
        });
        if (
          !Array.isArray(results) ||
          results.length !== entries.length ||
          entries.some((_, index) => results[index] === undefined)
        ) {
          return yield* new ReceiverBatchError({
            cause: new Error("Receiver batch result mismatch"),
          });
        }
        for (const [index, entry] of entries.entries()) {
          entry.completeUnsafe(Exit.succeed(results[index] ?? null));
        }
      },
      Semaphore.withPermit(serial),
      Effect.forkIn(scope),
      Effect.flatMap(Fiber.join),
    ),
  ).pipe(RequestResolver.batchN(maxBatch > 1 ? Math.ceil(maxBatch) : 1));

  const run = Effect.runPromiseWith(context);
  return ({ userId, organizationId }: ReceiverIdentity): Promise<RealtimeReceiver | null> =>
    run(
      Effect.request(new Lookup({ identity: { userId, organizationId } }), resolver).pipe(
        Effect.forkIn(scope),
        Effect.flatMap(Fiber.join),
      ),
    );
});
