import { Effect, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";

export async function viewingClock() {
  const runtime = ManagedRuntime.make(TestClock.layer());
  const clock = await runtime.runPromise(TestClock.testClockWith(Effect.succeed));
  return {
    clock,
    async advance(ms: number) {
      // Let the HTTP promise and the pane's handover microtask settle before advancing.
      await new Promise<void>((resolve) => setImmediate(resolve));
      await runtime.runPromise(TestClock.adjust(ms));
    },
    [Symbol.asyncDispose]: () => runtime.dispose(),
  };
}
