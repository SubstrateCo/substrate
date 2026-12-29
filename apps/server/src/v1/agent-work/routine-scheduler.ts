import { fireRoutines, nextRoutineFireAt, type Database } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import type { CommittedPublisher } from "../../shared/committed";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect } from "effect";

/** Finds a schedule change whose wake a crash lost. Each instance wakes on its own writes. */
const routineBackstopMs = 5 * 60_000;

/**
 * Fires routines when the earliest one is due instead of checking every 30 s. A routine write on
 * this instance wakes it to read the new earliest time.
 */
export const createRoutineScheduler = Effect.fn("createRoutineScheduler")(function* (deps: {
  db: Database;
  publish: CommittedPublisher;
}) {
  const { db, publish } = deps;
  const clock = yield* Clock.Clock;
  const loop = yield* createWakeLoop(
    Effect.tryPromise({
      try: async () => {
        let next = await nextRoutineFireAt(db, new Date(clock.currentTimeMillisUnsafe()));
        if (next && next.getTime() <= clock.currentTimeMillisUnsafe()) {
          await publish(await fireRoutines(db, new Date(clock.currentTimeMillisUnsafe()), next));
          next = await nextRoutineFireAt(db, new Date(clock.currentTimeMillisUnsafe()));
        }
        return next?.getTime();
      },
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    {
      backstopMs: routineBackstopMs,
      reportFailure: () => console.error("Routine scheduling failed"),
    },
  );
  return loop;
});
