import { Cause, Effect, Exit, Fiber, Scope, Semaphore } from "effect";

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
      await runNotification(
        scope,
        reads.withPermit(
          Effect.promise((signal) =>
            read(signal).catch((error) => {
              if (!signal.aborted) console.warn("Notification feed refresh failed.", error);
            }),
          ),
        ),
      );
    },
    close() {
      Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
