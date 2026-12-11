import type { RealtimeHint } from "@substrate/contracts/realtime";

import { BackgroundWorkError } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import { Clock, Effect, Scope } from "effect";

/** While a call, ring or cleanup exists, the sweep and the cleanup run this often. */
const meetingSweepMs = 5_000;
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
  // Stop scheduling before draining the independent provider cleanup passes.
  const cleanupScope = yield* Scope.fork(yield* Effect.scope);
  let sweeping = false;
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      await meetings.sweep();
    } catch (error) {
      console.error(
        "Meeting cleanup failed",
        error instanceof Error ? error.name : "Unknown error",
      );
    } finally {
      sweeping = false;
    }
  }
  const cleaning = new Set<"sfu" | "turn">();
  async function cleanup(provider: "sfu" | "turn") {
    if (cleaning.has(provider)) return;
    cleaning.add(provider);
    try {
      if (provider === "sfu") await meetings.cleanupSfu();
      else await meetings.cleanupTurn();
    } catch (error) {
      console.error(
        "Meeting media cleanup failed",
        error instanceof Error ? error.name : "Unknown error",
      );
    } finally {
      cleaning.delete(provider);
    }
  }
  const loop = yield* createWakeLoop(
    Effect.gen(function* () {
      // Most checks find no call, ring or cleanup: one read spares the sweep and the cleanup reads.
      const hasWork = yield* Effect.tryPromise({
        try: () => meetings.hasWork(),
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      if (!hasWork) return undefined;
      yield* Effect.promise(sweep).pipe(Effect.uninterruptible, Effect.forkIn(cleanupScope));
      yield* Effect.promise(() => cleanup("sfu")).pipe(
        Effect.uninterruptible,
        Effect.forkIn(cleanupScope),
      );
      yield* Effect.promise(() => cleanup("turn")).pipe(
        Effect.uninterruptible,
        Effect.forkIn(cleanupScope),
      );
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
