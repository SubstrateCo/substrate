const maxDelay = 2 ** 31 - 1;

/**
 * Runs `onTick` at each timestamp returned by `nextAt(now)` (stopping when it returns null).
 * Clamps delays to the browser 32-bit timer limit, retries early wakeups, and pauses while hidden.
 */
export function startVisibleClock(
  nextAt: (now: number) => number | null,
  onTick: (now: number) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") return;
    const now = Date.now();
    const target = nextAt(now);
    if (target === null) return;
    timer = setTimeout(
      () => {
        const current = Date.now();
        if (current >= target) onTick(current);
        schedule();
      },
      Math.min(Math.max(target - now, 0), maxDelay),
    );
  };
  const resync = () => {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") return;
    onTick(Date.now());
    schedule();
  };
  schedule();
  document.addEventListener("visibilitychange", resync);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", resync);
  };
}
