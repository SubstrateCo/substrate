/** Tracks per-key exponential retry backoff timestamps in memory. */
export function createRetryBackoffMap(options: { firstRetryMs: number; maxRetryMs: number }) {
  const entries = new Map<string, { at: number; delayMs: number }>();
  const { firstRetryMs, maxRetryMs } = options;
  return {
    /** Records a failure and returns the next retry timestamp in milliseconds. */
    scheduleFailure(key: string, now: number) {
      const delayMs = Math.min((entries.get(key)?.delayMs ?? firstRetryMs / 2) * 2, maxRetryMs);
      const at = now + delayMs;
      entries.set(key, { at, delayMs });
      return at;
    },
    /** Defers a key until `at` while resetting its failure backoff. */
    defer(key: string, at: number) {
      entries.set(key, { at, delayMs: firstRetryMs / 2 });
    },
    clear(key: string) {
      entries.delete(key);
    },
    /** Drops entries whose due time has passed and that are no longer active. */
    prune(now: number, active: ReadonlySet<string>) {
      for (const [key, entry] of entries) {
        if (entry.at <= now && !active.has(key)) entries.delete(key);
      }
    },
    /** Keys whose scheduled time is still in the future. */
    waiting(now: number) {
      return [...entries].flatMap(([key, entry]) => (entry.at > now ? [key] : []));
    },
    /** Earliest scheduled timestamp across all tracked keys, or `undefined` when empty. */
    nextAt() {
      const next = Math.min(...[...entries.values()].map((entry) => entry.at));
      return Number.isFinite(next) ? next : undefined;
    },
  };
}
