import type { RealtimeHint } from "@substrate/contracts/realtime";

import { tryBackgroundWork } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect, Scope } from "effect";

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
  const cleanupScope = yield* Scope.fork(yield* Effect.scope);
  function singleFlight(run: () => Promise<void>, failure: string) {
    let running = false;
    return Effect.promise(async () => {
      if (running) return;
      running = true;
      try {
        await run();
      } catch (error) {
        console.error(failure, error instanceof Error ? error.name : "Unknown error");
      } finally {
        running = false;
      }
    }).pipe(Effect.uninterruptible, Effect.forkIn(cleanupScope));
  }
  const sweep = singleFlight(() => meetings.sweep(), "Meeting cleanup failed");
  const cleanupSfu = singleFlight(() => meetings.cleanupSfu(), "Meeting media cleanup failed");
  const cleanupTurn = singleFlight(() => meetings.cleanupTurn(), "Meeting media cleanup failed");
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
