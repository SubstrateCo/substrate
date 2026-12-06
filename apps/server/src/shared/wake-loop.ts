export interface Timers {
  now(): number;
  /** Runs `run` after `ms` and returns a function that cancels it. */
  setTimeout(run: () => void, ms: number): () => void;
}

export const systemTimers: Timers = {
  now: () => Date.now(),
  setTimeout(run, ms) {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/**
 * Runs background work when something makes it due instead of on a fixed tick. `start` runs it
 * once. Afterwards it runs when `wake` is called (at once, or at a given time), at the due time
 * `run` returns, and at the latest `backstopMs` after its last run. The backstop finds work that
 * a crashed process or another server instance left without a wake. One run at a time: a wake
 * during a run runs again right after it. A failed run waits for the next wake or the backstop.
 */
export function createWakeLoop(
  run: () => Promise<number | undefined | void>,
  options: { backstopMs: number; timers?: Timers; reportFailure?: () => void },
) {
  const timers = options.timers ?? systemTimers;
  let started = false;
  let stopped = false;
  let running: Promise<void> | undefined;
  let again = false;
  let planned: { at: number; cancel: () => void } | undefined;

  function plan(at: number) {
    if (!started || stopped || (planned && planned.at <= at)) return;
    if (planned) planned.cancel();
    const cancel = timers.setTimeout(
      () => {
        planned = undefined;
        execute();
      },
      Math.max(0, at - timers.now()),
    );
    planned = { at, cancel };
  }

  function execute() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    if (planned) planned.cancel();
    planned = undefined;
    let due: number | undefined;
    running = (async () => {
      try {
        due = (await run()) ?? undefined;
      } catch {
        options.reportFailure?.();
      }
    })().finally(() => {
      running = undefined;
      if (again) {
        again = false;
        execute();
        return;
      }
      const at = timers.now();
      // A due time that has already passed waits a second, so a clock skew cannot spin the loop.
      plan(Math.max(at + 1_000, Math.min(due ?? Infinity, at + options.backstopMs)));
    });
  }

  return {
    /** Runs now, or no later than `at`. */
    wake(at?: number) {
      if (!started || stopped) return;
      if (at === undefined || at <= timers.now()) execute();
      else plan(at);
    },
    /** Resolves when no run is in progress. */
    async idle() {
      while (running) await running;
    },
    start() {
      started = true;
      execute();
      return async () => {
        stopped = true;
        if (planned) planned.cancel();
        planned = undefined;
        await running;
      };
    },
  };
}

/**
 * A wake loop whose run triggers `worker` and waits for it, then returns what `next` says is due.
 * Stopping also waits for the worker.
 */
export function createWorkerLoop(
  worker: { trigger(): void; idle(): Promise<void> },
  next: () => Promise<number | undefined> | number | undefined,
  options: { backstopMs: number; timers?: Timers },
) {
  const loop = createWakeLoop(async () => {
    worker.trigger();
    await worker.idle();
    return next();
  }, options);
  return {
    start: () => {
      const stop = loop.start();
      return async () => {
        await stop();
        await worker.idle();
      };
    },
    /** Runs now, or no later than `at`. */
    wake: (at?: number) => loop.wake(at),
    idle: () => loop.idle(),
  };
}
