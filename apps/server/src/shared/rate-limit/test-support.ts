import type { RateLimiter } from "./types";

// Tests of unrelated application policy do not spend shared admission budgets.
export const allowRateLimiter: RateLimiter = {
  consume: async () => ({ allowed: true, retryAfterSeconds: 0 }),
};
