/**
 * How long a quit or an update install waits for a clean shutdown. Shutdown waits on the server
 * and on agent processes, so it has no bound of its own, and the running app holds the
 * single-instance lock: a relaunch while it waits only focuses the closing app. The server keeps
 * the leases of turns this host did not end, and resumes them when the host is back.
 */
export const quitShutdownDeadlineMs = 5_000;

/** Waits for the task, or until the deadline. The task keeps running after a timeout. */
export async function settleWithin(task: Promise<unknown>, deadlineMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timed-out">((resolve) => {
    timer = setTimeout(() => resolve("timed-out"), deadlineMs);
  });
  try {
    return await Promise.race([
      task.then(
        () => "settled" as const,
        () => "settled" as const,
      ),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function createLifecycle(steps: {
  stopAgentWork(): void | Promise<void>;
  closeSessions(): void | Promise<void>;
  disposeWorker(): void | Promise<void>;
  disconnectRealtime(): void;
}) {
  let pending: Promise<void> | undefined;
  return {
    shutdown() {
      pending ??= (async () => {
        try {
          await steps.stopAgentWork();
        } finally {
          try {
            await steps.closeSessions();
          } finally {
            steps.disconnectRealtime();
            await steps.disposeWorker();
          }
        }
      })().finally(() => {
        pending = undefined;
      });
      return pending;
    },
  };
}
