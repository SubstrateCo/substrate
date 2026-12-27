import { vi } from "bun:test";

// bun:test leaves setImmediate real while fake timers are on, so this waits for every pending
// promise job without moving the fake clock.
const drain = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Advances Bun's fake clock by `ms` and lets promise jobs run between timers.
 *
 * Bun 1.4 has only the synchronous `advanceTimersByTime`. A timer that a callback schedules
 * after an `await` would otherwise wait for the next advance. Replace this with
 * `vi.advanceTimersByTimeAsync` when Bun provides it.
 *
 * Each step fires its due timers in order, then lets promise jobs run. A timer that a promise job
 * schedules starts at the end of its step, so a larger `stepMs` suits only spans of many minutes
 * whose timers do not depend on that; it keeps them from taking millions of steps.
 */
export async function advanceTimersAsync(ms = 0, stepMs = 1) {
  if (!Number.isFinite(stepMs) || stepMs <= 0)
    throw new RangeError("stepMs must be a positive finite number.");
  await drain();
  vi.advanceTimersByTime(0);
  await drain();
  for (let elapsed = 0; elapsed < ms; elapsed += stepMs) {
    vi.advanceTimersByTime(Math.min(stepMs, ms - elapsed));
    await drain();
  }
}
