import type { RuntimeWork } from "./work.ts";
import { Effect, Latch } from "effect";

/** One active cycle and at most one follow-up, even when many hints arrive during a run. */
export function createRuntimeCycle<E>(
  work: RuntimeWork,
  task: Effect.Effect<void, E>,
  active: () => boolean,
  failure: string,
) {
  let pending = false;
  const idle = Latch.makeUnsafe(true);
  const drain = Effect.gen(function* () {
    while (active() && pending) {
      pending = false;
      yield* work.run(task, failure);
    }
  }).pipe(Effect.ensuring(Effect.sync(() => idle.openUnsafe())));
  return {
    wake() {
      if (!active()) return;
      pending = true;
      // A port can synchronously wake us before fork returns its fiber.
      if (!idle.closeUnsafe()) return;
      if (!work.fork(drain, failure)) idle.openUnsafe();
    },
    busy: () => !idle.isOpen(),
    idle: idle.await,
  };
}
