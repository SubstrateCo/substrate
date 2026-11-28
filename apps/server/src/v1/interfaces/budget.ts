/**
 * Token buckets that cap how fast one viewer's interface can call workspace tools. They keep a
 * runaway script from flooding the database; each server instance keeps its own buckets.
 */
export interface CallBudgetOptions {
  capacity: number;
  refillPerSecond: number;
  maxKeys?: number;
  now?: () => number;
}

export function createCallBudget({
  capacity,
  refillPerSecond,
  maxKeys = 10_000,
  now = Date.now,
}: CallBudgetOptions) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    /** Takes one token for the key, or returns the seconds until one is available. */
    take(key: string): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
      const time = now();
      const bucket = buckets.get(key) ?? { tokens: capacity, at: time };
      const tokens = Math.min(
        capacity,
        bucket.tokens + ((time - bucket.at) / 1000) * refillPerSecond,
      );
      if (tokens < 1) {
        buckets.set(key, { tokens, at: time });
        return { allowed: false, retryAfterSeconds: Math.ceil((1 - tokens) / refillPerSecond) };
      }
      if (!buckets.has(key) && buckets.size >= maxKeys) {
        const oldest = buckets.keys().next();
        if (!oldest.done) buckets.delete(oldest.value);
      }
      buckets.delete(key);
      buckets.set(key, { tokens: tokens - 1, at: time });
      return { allowed: true };
    },
  };
}
