import { Data, Effect, Option } from "effect";

/**
 * How long a quit or an update install waits for a clean shutdown. Shutdown waits on the server
 * and on agent processes, so it has no bound of its own, and the running app holds the
 * single-instance lock: a relaunch while it waits only focuses the closing app. The server keeps
 * the leases of turns this host did not end, and resumes them when the host is back.
 */
export const quitShutdownDeadlineMs = 5_000;

/** Waits for the task, or until the deadline. The task keeps running after a timeout. */
export function settleWithin(task: Promise<unknown>, deadlineMs: number) {
  return Effect.runPromise(
    Effect.promise(() => task).pipe(
      Effect.exit,
      Effect.timeoutOption(deadlineMs),
      Effect.map((result) =>
        Option.isSome(result) ? ("settled" as const) : ("timed-out" as const),
      ),
    ),
  );
}

type Cleanup = () => void | Promise<void>;

class ShutdownError extends Data.TaggedError("ShutdownError")<{ cause: unknown }> {}

const cleanup = (step: Cleanup) =>
  Effect.tryPromise({
    try: async () => step(),
    catch: (cause) => new ShutdownError({ cause }),
  });

/** Each cleanup owns its failure. A failed sibling must not release the quit barrier early. */
export function drainShutdown(steps: Cleanup[], report: (error: ShutdownError) => void) {
  return Effect.runPromise(
    Effect.forEach(
      steps,
      (step) => cleanup(step).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
      { concurrency: "unbounded", discard: true },
    ),
  );
}

export function createLifecycle(steps: {
  stopDaemon(): Promise<void>;
  disconnectRealtime(): void;
}) {
  let pending: Promise<void> | undefined;
  return {
    shutdown() {
      pending ??= steps.stopDaemon().finally(() => {
        pending = undefined;
        steps.disconnectRealtime();
      });
      return pending;
    },
  };
}
