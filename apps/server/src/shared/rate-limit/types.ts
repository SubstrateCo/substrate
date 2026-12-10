export type RatePolicy = { name: string; capacity: number } & (
  | { kind: "bucket"; refillPerSecond: number }
  | { kind: "window"; windowSeconds: number }
);

export type RateDecision = { allowed: boolean; retryAfterSeconds: number };

export interface RateLimiter {
  consume(policy: RatePolicy, subject: readonly string[], cost?: number): Promise<RateDecision>;
}
