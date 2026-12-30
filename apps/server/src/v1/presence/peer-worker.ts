import type { BackgroundWorkError } from "../../shared/background-work-error";
import { type Cause, Deferred, Effect, Exit, Queue, Scope } from "effect";

export type PeerError = BackgroundWorkError | Cause.TimeoutError;
type Command = Effect.Effect<void, PeerError>;
type Work = { command: Command; done: Deferred.Deferred<void> };

/** The budget includes the running command. Closing never needs a free queue slot. */
const capacity = 64;

export function createPeerWorker(fail: () => void, release: Command) {
  const scope = Scope.makeUnsafe();
  const queue = Effect.runSync(Queue.bounded<Work>(capacity));
  let closing: Promise<void> | undefined;
  const worker = Effect.gen(function* () {
    for (;;) {
      const { command, done } = yield* Queue.peek(queue);
      const result = yield* Effect.exit(command);
      Queue.takeUnsafe(queue);
      Deferred.doneUnsafe(done, Exit.void);
      if (Exit.isFailure(result)) fail();
    }
  });
  Effect.runSync(
    Effect.gen(function* () {
      yield* Scope.addFinalizer(
        scope,
        Effect.gen(function* () {
          for (const { done } of yield* Queue.clear(queue)) Deferred.doneUnsafe(done, Exit.void);
          yield* Queue.shutdown(queue);
          const result = yield* Effect.exit(release);
          if (Exit.isFailure(result)) fail();
        }),
      );
      yield* worker.pipe(Effect.forkIn(scope));
    }),
  );
  return {
    enqueue(command: Command) {
      if (closing) return Promise.resolve();
      const done = Deferred.makeUnsafe<void>();
      if (!Queue.offerUnsafe(queue, { command, done })) {
        fail();
        return Promise.resolve();
      }
      return Effect.runPromise(Deferred.await(done));
    },
    close() {
      return (closing ??= Effect.runPromise(Scope.close(scope, Exit.void)));
    },
  };
}
