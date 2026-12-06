import type { Timers } from "./wake-loop";

/**
 * Timers that fire only when a test advances the clock. After each timer, `idle` lets its work
 * finish; pass the worker's own idle check when that work does real I/O.
 */
export function fakeTimers(start = 0, idle?: () => Promise<void>) {
  let now = start;
  let next = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    now: () => now,
    setTimeout(run, ms) {
      const id = next++;
      pending.set(id, { at: now + ms, run });
      return () => pending.delete(id);
    },
  };
  const settle = async () => {
    for (let index = 0; index < 20; index++) await Promise.resolve();
    await idle?.();
  };
  return {
    timers,
    /** Timers still waiting. */
    pending: () => [...pending.values()].map(({ at }) => at).sort((a, b) => a - b),
    /** Moves the clock forward, firing each timer that falls due and letting its work settle. */
    async advance(ms: number) {
      const until = now + ms;
      await settle();
      for (let fired = 0; ; fired++) {
        if (fired > 10_000) throw new Error("Timers keep firing without the clock moving on.");
        const due = [...pending.entries()]
          .filter(([, timer]) => timer.at <= until)
          .sort(([, a], [, b]) => a.at - b.at)
          .at(0);
        if (!due) break;
        pending.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
        await settle();
      }
      now = until;
      await settle();
    },
    settle,
  };
}
