export type Retry = { at: number; delayMs?: number };

export function retryAfterFailure(now: number, maxRetryMs: number, previous?: Retry) {
  const delayMs = Math.min(previous?.delayMs ? previous.delayMs * 2 : 60_000, maxRetryMs);
  return { at: now + delayMs, delayMs };
}

/** Tracks per-key exponential retry backoff timestamps in memory. */
export function createRetryBackoffMap(maxRetryMs: number) {
  const entries = new Map<string, Retry>();
  return {
    /** Records a failure and returns the next retry timestamp in milliseconds. */
    scheduleFailure(key: string, now: number) {
      const retry = retryAfterFailure(now, maxRetryMs, entries.get(key));
      entries.set(key, retry);
      return retry.at;
    },
    /** Defers a key until `at` while resetting its failure backoff. */
    defer(key: string, at: number) {
      entries.set(key, { at });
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
