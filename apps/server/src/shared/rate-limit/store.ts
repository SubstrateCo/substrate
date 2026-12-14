import { ServiceError } from "../service-result";
import { createRateLimitStore } from "./store-effect";
import type { RateLimiter } from "./types";
import { RedisClient } from "bun";
import { Effect } from "effect";

export function createRateLimiter(options: { url: string; prefix: string; timeoutMs?: number }) {
  const store = createRateLimitStore(
    options,
    () =>
      new RedisClient(options.url, {
        enableOfflineQueue: false,
        autoReconnect: false,
        connectionTimeout: options.timeoutMs ?? 1_000,
      }),
  );
  const limiter = {
    async consume(policy, subject, cost = 1) {
      const result = await Effect.runPromise(
        store.consume(policy, subject, cost).pipe(Effect.result),
      );
      if (result._tag === "Failure")
        throw new ServiceError(
          "SERVICE_UNAVAILABLE",
          "Rate limiting is unavailable. Try again shortly.",
          undefined,
          1,
        );
      return result.success;
    },
    close: store.close,
  } satisfies RateLimiter & { close(): void };
  return limiter;
}
