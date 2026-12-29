import { SignInFailed, type SignInRequired } from "./oauth.ts";
import { Cause, Effect, Exit, Fiber, FiberMap, RcMap, Scope, Semaphore } from "effect";

/** A connection's vault writes and token rotations share a permit until the last waiter leaves. */
export function createConnectionWork() {
  const scope = Scope.makeUnsafe();
  const { locks, signIns, operations, signal } = Effect.runSync(
    Effect.gen(function* () {
      const locks = yield* RcMap.make({ lookup: (_key: string) => Semaphore.make(1) });
      const operations = yield* Scope.fork(scope, "parallel");
      const signIns = yield* FiberMap.make<string, void, SignInFailed | SignInRequired>();
      // Abort provider requests before draining writes and releasing the connection locks.
      const signal = yield* Effect.abortSignal;
      return { locks, signIns, operations, signal };
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );

  function exclusive<A, E>(key: string, task: Effect.Effect<A, E>) {
    return Effect.scoped(Effect.flatMap(RcMap.get(locks, key), (lock) => lock.withPermit(task)));
  }

  return {
    signal,
    locked<A>(key: string, task: () => Promise<A>) {
      const write = Effect.uninterruptible(
        Effect.promise(async () => {
          signal.throwIfAborted();
          return task();
        }),
      );
      return Effect.runPromise(
        exclusive(key, write).pipe(
          Effect.forkIn(operations, { startImmediately: true }),
          Effect.flatMap(Fiber.join),
        ),
      );
    },
    async signIn(key: string, task: Effect.Effect<void, SignInFailed | SignInRequired>) {
      const exit = await Effect.runPromise(
        FiberMap.run(signIns, key, exclusive(key, task)).pipe(Effect.flatMap(Fiber.await)),
      );
      if (Exit.isSuccess(exit)) return;
      if (Cause.hasInterruptsOnly(exit.cause)) throw new SignInFailed("Sign-in was cancelled.");
      throw Cause.squash(exit.cause);
    },
    cancel: (key: string) => Effect.runPromise(FiberMap.remove(signIns, key)),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}
