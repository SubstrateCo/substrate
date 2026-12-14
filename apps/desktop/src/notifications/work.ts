import { Cause, Data, Effect, Exit, Fiber, Scope, Semaphore } from "effect";

class FeedReadError extends Data.TaggedError("FeedReadError")<{ cause: unknown }> {}

/** A superseded notification is a normal completion at the Electron boundary. */
export async function runNotification<A>(scope: Scope.Scope, task: Effect.Effect<A>) {
  const fiber = Effect.runSync(Effect.forkIn(task, scope, { startImmediately: true }));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  if (Exit.isSuccess(exit)) return exit.value;
  if (!Cause.hasInterruptsOnly(exit.cause)) throw Cause.squash(exit.cause);
}

/** Serialize feed reads within one workspace or account. Never wait behind a retired feed. */
export function createNotificationFeed() {
  const scope = Scope.makeUnsafe();
  const reads = Semaphore.makeUnsafe(1);
  return {
    scope,
    async refresh(read: (signal: AbortSignal) => Promise<void>) {
      const task = Effect.tryPromise({ try: read, catch: (cause) => new FeedReadError({ cause }) });
      await runNotification(scope, reads.withPermit(Effect.ignore(task)));
    },
    close() {
      Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
