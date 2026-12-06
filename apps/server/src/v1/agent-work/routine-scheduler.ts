import { fireRoutines, nextRoutineFireAt, type Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { createWakeLoop, systemTimers, type Timers } from "../../shared/wake-loop";

/** Finds a schedule change whose wake a crash lost. Each instance wakes on its own writes. */
const routineBackstopMs = 5 * 60_000;

/**
 * Fires routines when the earliest one is due instead of checking every 30 s. A routine write on
 * this instance wakes it to read the new earliest time.
 */
export function createRoutineScheduler(deps: {
  db: Database;
  publish: CommittedPublisher;
  timers?: Timers;
}) {
  const { db, publish, timers = systemTimers } = deps;
  const loop = createWakeLoop(
    async () => {
      let next = await nextRoutineFireAt(db, new Date(timers.now()));
      if (next && next.getTime() <= timers.now()) {
        await publish(await fireRoutines(db, new Date(timers.now())));
        next = await nextRoutineFireAt(db, new Date(timers.now()));
      }
      return next?.getTime();
    },
    {
      backstopMs: routineBackstopMs,
      timers,
      reportFailure: () => console.error("Routine scheduling failed"),
    },
  );
  return { start: () => loop.start(), wake: () => loop.wake(), idle: () => loop.idle() };
}
