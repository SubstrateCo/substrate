import { Effect, Exit, Fiber, Scope } from "effect";

/** Owns synchronous resources and cancellable deadlines for a meeting or connection. */
export class MediaScope<Key> {
  private readonly pending = new Map<Key, Fiber.Fiber<void>>();

  constructor(private readonly scope = Effect.runSync(Scope.make())) {}

  fork<ChildKey>() {
    return new MediaScope<ChildKey>(Effect.runSync(Scope.fork(this.scope)));
  }

  acquire<A>(open: () => A, release: (resource: A) => void) {
    return Effect.runSync(
      Effect.acquireRelease(Effect.sync(open), (resource) =>
        Effect.sync(() => release(resource)),
      ).pipe(Scope.provide(this.scope)),
    );
  }

  has(key: Key) {
    return this.pending.has(key);
  }

  cancel(key: Key) {
    const fiber = this.pending.get(key);
    if (!fiber) return;
    this.pending.delete(key);
    Effect.runFork(Fiber.interrupt(fiber));
  }

  start(key: Key, delay: number, callback: () => void) {
    if (this.pending.has(key) || this.scope.state._tag === "Closed") return;
    const fiber = Effect.runSync(
      Effect.sleep(delay).pipe(Effect.forkIn(this.scope, { startImmediately: true })),
    );
    this.pending.set(key, fiber);
    // Run after the sleep exits so a watchdog can close its own connection synchronously.
    fiber.addObserver((exit) => {
      if (this.pending.get(key) !== fiber) return;
      this.pending.delete(key);
      if (Exit.isSuccess(exit)) callback();
    });
  }

  close() {
    this.pending.clear();
    Effect.runFork(Scope.close(this.scope, Exit.void));
  }
}
