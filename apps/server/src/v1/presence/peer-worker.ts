import type { BackgroundWorkError } from "../../shared/background-work-error";
import { type Cause, Effect, Exit, Queue, Scope } from "effect";

export type PeerError = BackgroundWorkError | Cause.TimeoutError;
type Command = Effect.Effect<void, PeerError>;

/** The budget includes the running command. Closing never needs a free queue slot. */
const capacity = 64;

export function createPeerWorker(fail: () => void, release: Command) {
  const scope = Scope.makeUnsafe();
  const queue = Effect.runSync(Queue.bounded<Command>(capacity));
  const pending = new Set<() => void>();
  let closed = false;
  const worker = Effect.gen(function* () {
    for (;;) {
      const command = yield* Queue.take(queue);
      const result = yield* Effect.exit(command);
      if (Exit.isFailure(result)) fail();
    }
  });
  Effect.runSync(
    Effect.gen(function* () {
      yield* Scope.addFinalizer(
        scope,
        Effect.gen(function* () {
          yield* Queue.shutdown(queue);
          for (const done of pending) done();
          pending.clear();
          const result = yield* Effect.exit(release);
          if (Exit.isFailure(result)) fail();
        }),
      );
      yield* worker.pipe(Effect.forkIn(scope));
    }),
  );
  return {
    enqueue(command: Command) {
      if (closed) return Promise.resolve();
      if (pending.size >= capacity) {
        fail();
        return Promise.resolve();
      }
      const { promise, resolve } = Promise.withResolvers<void>();
      pending.add(resolve);
      Queue.offerUnsafe(
        queue,
        command.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              pending.delete(resolve);
              resolve();
            }),
          ),
        ),
      );
      return promise;
    },
    close() {
      closed = true;
      return Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}
