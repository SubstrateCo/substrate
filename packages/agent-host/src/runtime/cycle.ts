import type { RuntimeWork } from "./work.ts";
import { Effect, Fiber, Option, Queue } from "effect";

/** One active cycle and at most one follow-up, even when many hints arrive during a run. */
export function createRuntimeCycle<E>(
  work: RuntimeWork,
  task: Effect.Effect<void, E>,
  active: () => boolean,
  failure: string,
) {
  const pending = Effect.runSync(Queue.dropping<void>(1));
  let running: Fiber.Fiber<void> | undefined;
  const drain = Effect.gen(function* () {
    while (active() && Option.isSome(yield* Queue.poll(pending))) {
      const current = work.fork(task, failure);
      if (current) yield* Fiber.join(current);
    }
  });
  return {
    wake() {
      if (!active()) return;
      Queue.offerUnsafe(pending, undefined);
      if (!running || running.pollUnsafe()) {
        running = work.fork(drain, failure);
      }
    },
    busy: () => running !== undefined && running.pollUnsafe() === undefined,
    idle: Effect.suspend(() => (running ? Fiber.join(running) : Effect.void)),
  };
}
