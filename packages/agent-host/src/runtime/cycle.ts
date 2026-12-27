import type { RuntimeWork } from "./work.ts";
import { Deferred, Effect } from "effect";

/** One active cycle and at most one follow-up, even when many hints arrive during a run. */
export function createRuntimeCycle<E>(
  work: RuntimeWork,
  task: Effect.Effect<void, E>,
  active: () => boolean,
  failure: string,
) {
  let pending = false;
  let running: Deferred.Deferred<void> | undefined;
  const drain = Effect.gen(function* () {
    while (active() && pending) {
      pending = false;
      yield* work.run(task, failure);
    }
  });
  return {
    wake() {
      if (!active()) return;
      pending = true;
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
