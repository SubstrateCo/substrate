import type { RealtimeHint } from "@substrate/contracts/realtime";

import { tryBackgroundWork } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect, FiberMap } from "effect";

/** While a call, ring or cleanup exists, the sweep and the cleanup run this often. */
const meetingSweepMs =
  process.env.NODE_ENV === "test" && process.env.SUBSTRATE_E2E_MEETING_SWEEP_MS
    ? Number(process.env.SUBSTRATE_E2E_MEETING_SWEEP_MS)
    : 5_000;
/** Finds work whose hint this instance missed: a crash between commit and publish. */
const meetingBackstopMs = 60_000;

/**
 * Sweeps calls and rings and cleans up media while meeting work exists. Without work it does not
 * tick: a meetings hint from any instance wakes it, and a slow backstop checks again.
 */
export const createMeetingSweeper = Effect.fn("createMeetingSweeper")(function* (meetings: {
  hasWork(): Promise<boolean>;
  sweep(): Promise<void>;
  cleanupSfu(): Promise<void>;
  cleanupTurn(): Promise<void>;
}) {
  const clock = yield* Clock.Clock;
  type Job = "sweep" | "cleanupSfu" | "cleanupTurn";
  const jobs = yield* FiberMap.make<Job>();
  function runJob(job: Job) {
    const failure = job === "sweep" ? "Meeting cleanup failed" : "Meeting media cleanup failed";
    const work = tryBackgroundWork(() => meetings[job]()).pipe(
      Effect.catch(({ cause }) =>
        Effect.sync(() =>
          console.error(failure, cause instanceof Error ? cause.name : "Unknown error"),
        ),
      ),
      Effect.uninterruptible,
    );
    return FiberMap.run(jobs, job, work, { onlyIfMissing: true });
  }
  const sweep = runJob("sweep");
  const cleanupSfu = runJob("cleanupSfu");
  const cleanupTurn = runJob("cleanupTurn");
  const loop = yield* createWakeLoop(
    Effect.gen(function* () {
      const hasWork = yield* tryBackgroundWork(() => meetings.hasWork());
      if (!hasWork) return undefined;
      yield* sweep;
      yield* cleanupSfu;
      yield* cleanupTurn;
      return clock.currentTimeMillisUnsafe() + meetingSweepMs;
    }),
    { backstopMs: meetingBackstopMs, reportFailure: () => console.error("Meeting cleanup failed") },
  );
  return {
    idle: loop.idle,
    /** Called with every hint this instance publishes or receives. */
    changed(hints: readonly Pick<RealtimeHint, "domain">[]) {
      return hints.some((hint) => hint.domain === "meetings")
        ? loop.wake(clock.currentTimeMillisUnsafe() + meetingSweepMs)
        : Effect.void;
    },
  };
});
