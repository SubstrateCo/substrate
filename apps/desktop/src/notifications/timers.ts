import { Effect, type Scope } from "effect";

export type CancelTimer = () => void;

export interface Clock {
  now(): number;
  setTimeout(callback: () => void, delay: number): CancelTimer;
}

/** Keep the unreferenced Electron timer and the deterministic test clock interruptible. */
export function schedule(scope: Scope.Scope, clock: Clock, delay: number, run: () => void) {
  const timer = Effect.callback<void>((resume) => {
    const cancel = clock.setTimeout(() => resume(Effect.sync(run)), delay);
    return Effect.sync(cancel);
  });
  const fiber = Effect.runSync(Effect.forkIn(timer, scope, { startImmediately: true }));
  return () => fiber.interruptUnsafe();
}

// Node timers overflow above this delay and fire at once.
const maxDelay = 2 ** 31 - 1;

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, delay) => {
    const handle = setTimeout(callback, Math.min(Math.max(delay, 0), maxDelay));
    handle.unref();
    return () => clearTimeout(handle);
  },
};
