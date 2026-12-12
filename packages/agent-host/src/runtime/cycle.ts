import type { RuntimeWork } from "./work.ts";
import { Deferred, Effect, Option, Queue } from "effect";

/** One active cycle and at most one follow-up, even when many hints arrive during a run. */
export function createRuntimeCycle<E>(
  work: RuntimeWork,
  task: Effect.Effect<void, E>,
  active: () => boolean,
  failure: string,
) {
  const pending = Effect.runSync(Queue.dropping<void>(1));
  let running: Deferred.Deferred<void> | undefined;
  const drain = Effect.gen(function* () {
    while (active() && Option.isSome(yield* Queue.poll(pending))) {
      yield* work.run(task, failure);
    }
  });
  return {
    wake() {
      if (!active()) return;
      Queue.offerUnsafe(pending, undefined);
      if (running) return;
      // A port can synchronously wake us before fork returns its fiber.
      const done = Deferred.makeUnsafe<void>();
      running = done;
      const finish = () => {
        running = undefined;
        Deferred.doneUnsafe(done, Effect.void);
      };
      if (!work.fork(drain.pipe(Effect.ensuring(Effect.sync(finish))), failure)) finish();
    },
    busy: () => running !== undefined,
    idle: Effect.suspend(() => (running ? Deferred.await(running) : Effect.void)),
  };
}
