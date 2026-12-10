import type { RealtimeHint } from "@substrate/contracts/realtime";

import { createWakeLoop, systemTimers, type Timers } from "../../shared/wake-loop";

/** While a call, ring or cleanup exists, the sweep and the cleanup run this often. */
const meetingSweepMs = 5_000;
/** Finds work whose hint this instance missed: a crash between commit and publish. */
const meetingBackstopMs = 60_000;

/**
 * Sweeps calls and rings and cleans up media while meeting work exists. Without work it does not
 * tick: a meetings hint from any instance wakes it, and a slow backstop checks again.
 */
export function createMeetingSweeper(
  meetings: {
    hasWork(): Promise<boolean>;
    sweep(): Promise<void>;
    cleanupSfu(): Promise<void>;
    cleanupTurn(): Promise<void>;
  },
  timers: Timers = systemTimers,
) {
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
  const loop = createWakeLoop(
    async () => {
      // Most checks find no call, ring or cleanup: one read spares the sweep and the cleanup reads.
      try {
        if (!(await meetings.hasWork())) return undefined;
      } catch (error) {
        console.error(
          "Meeting cleanup failed",
          error instanceof Error ? error.name : "Unknown error",
        );
        return undefined;
      }
      void sweep();
      void cleanup("sfu");
      void cleanup("turn");
      return timers.now() + meetingSweepMs;
    },
    { backstopMs: meetingBackstopMs, timers },
  );
  return {
    start: () => loop.start(),
    /** Called with every hint this instance publishes or receives. */
    changed(hints: readonly Pick<RealtimeHint, "domain">[]) {
      if (hints.some((hint) => hint.domain === "meetings"))
        loop.wake(timers.now() + meetingSweepMs);
    },
  };
}
