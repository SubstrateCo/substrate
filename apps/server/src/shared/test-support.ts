import { Effect, Layer, ManagedRuntime, Scope } from "effect";
import { TestClock } from "effect/testing";

/** An Effect test clock for request and database fixtures with Promise entry points. */
export async function effectClock(start = 0, idle: () => Effect.Effect<void> = () => Effect.void) {
  const runtime = ManagedRuntime.make(
    Layer.merge(TestClock.layer(), Layer.effect(Scope.Scope, Effect.scope)),
  );
  await runtime.runPromise(TestClock.setTime(start));
  const clock = await runtime.runPromise(TestClock.testClockWith(Effect.succeed));
  const settle = () =>
    runtime.runPromise(
      Effect.gen(function* () {
        yield* idle();
        yield* Effect.yieldNow;
      }),
    );
  return {
    run: runtime.runPromise,
    runSync: runtime.runSync,
    now: () => clock.currentTimeMillisUnsafe(),
    async advance(ms: number) {
      await settle();
      const until = clock.currentTimeMillisUnsafe() + ms;
      // Real database I/O is not a test-clock sleep. Settle it at each deadline before moving on.
      for (;;) {
        const next = clock.stateUnsafe().sleeps.at(0)?.[0];
        if (next === undefined || next > until) break;
        await runtime.runPromise(TestClock.setTime(next));
        await settle();
      }
      await runtime.runPromise(TestClock.setTime(until));
      await settle();
    },
    pending: () => clock.stateUnsafe().sleeps.map(([at]) => at),
    settle,
    stop: runtime.dispose,
    [Symbol.asyncDispose]: runtime.dispose,
  };
}
