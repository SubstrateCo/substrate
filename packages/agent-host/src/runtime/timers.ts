import type { Clock as HostClock, RuntimeTimers } from "../ports.ts";
import { Clock, Duration, Effect, Exit, Scope } from "effect";

/** Keep the host's clock and timer boundary, including its deterministic test clock. */
export function createRuntimeClock(host: HostClock, timers: RuntimeTimers): Clock.Clock {
  const live = Effect.runSync(Clock.clockWith((clock) => Effect.succeed(clock)));
  return {
    currentTimeMillisUnsafe: () => host.now(),
    currentTimeMillis: Effect.sync(() => host.now()),
    currentTimeNanosUnsafe: () => BigInt(host.now()) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(host.now()) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: live.monotonicTimeNanos,
    sleep: (duration) =>
      Effect.callback<void>((resume) => {
        const cancel = timers.later(() => resume(Effect.void), Duration.toMillis(duration));
        return Effect.sync(cancel);
      }),
  };
}

export function createRuntimeTimers(clock: Clock.Clock, timers: RuntimeTimers) {
  const scope = Scope.makeUnsafe();
  let closed = false;
  return {
    schedule(task: Effect.Effect<void>) {
      if (closed) return () => {};
      const fiber = Effect.runSync(
        task.pipe(
          Effect.provideService(Clock.Clock, clock),
          Effect.forkIn(scope, { startImmediately: true }),
        ),
      );
      return () => fiber.interruptUnsafe();
    },
    every(callback: () => void, milliseconds: number) {
      if (closed) return;
      Effect.runSync(
        Effect.acquireRelease(
          Effect.sync(() => timers.every(callback, milliseconds)),
          (cancel) => Effect.sync(cancel),
        ).pipe(Effect.provideService(Scope.Scope, scope)),
      );
    },
    close: Effect.suspend(() => {
      closed = true;
      return Scope.close(scope, Exit.void);
    }),
  };
}
