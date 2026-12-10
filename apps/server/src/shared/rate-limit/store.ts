import { ServiceError } from "../service-result";
import { rateLimitScript } from "./script";
import type { RateLimiter, RatePolicy } from "./types";
import { RedisClient } from "bun";
import { createHash } from "node:crypto";
import { z } from "zod";

export function createRateLimiter(options: { url: string; prefix: string; timeoutMs?: number }) {
  type Connection = { client: RedisClient; ready: Promise<unknown> };
  let connection: Connection | undefined;
  let lastWarning = 0;
  function connect() {
    if (!connection) {
      const client = new RedisClient(options.url, {
        enableOfflineQueue: false,
        autoReconnect: false,
        connectionTimeout: options.timeoutMs ?? 1_000,
      });
      connection = { client, ready: client.connect() };
    }
    return connection;
  }
  function close(current = connection) {
    if (current === connection) connection = undefined;
    current?.client.close();
  }
  const limiter = {
    async consume(policy: RatePolicy, subject: readonly string[], cost = 1) {
      if (!Number.isInteger(cost) || cost < 1) throw new Error("Invalid rate-limit cost.");
      if (!Number.isFinite(policy.capacity) || policy.capacity < 1)
        throw new Error("Invalid rate-limit capacity.");
      const interval =
        policy.kind === "bucket" ? policy.refillPerSecond : policy.windowSeconds * 1000;
      if (!Number.isFinite(interval) || interval <= 0)
        throw new Error("Invalid rate-limit interval.");
      const digest = createHash("sha256").update(JSON.stringify(subject)).digest("hex");
      const key = `${options.prefix}:${policy.name}:${digest}`;
      const current = connect();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            // A timed-out consume must never queue an admission for later execution.
            close(current);
            reject(new Error("Admission deadline exceeded"));
          }, options.timeoutMs ?? 1_000);
        });
        const work = async () => {
          await current.ready;
          // EVAL has no script-cache recovery round trip and is safe on Valkey 8.
          const result = await current.client.send("EVAL", [
            rateLimitScript,
            "1",
            key,
            policy.kind,
            String(policy.capacity),
            String(interval),
            String(cost),
          ]);
          const [allowed, retryMs] = z.tuple([z.number(), z.number()]).parse(result);
          return { allowed: allowed === 1, retryAfterSeconds: Math.ceil(retryMs / 1000) };
        };
        return await Promise.race([work(), deadline]);
      } catch {
        close(current);
        if (Date.now() - lastWarning >= 30_000) {
          lastWarning = Date.now();
          console.warn("Rate-limit store unavailable", policy.name);
        }
        throw new ServiceError(
          "SERVICE_UNAVAILABLE",
          "Rate limiting is unavailable. Try again shortly.",
          undefined,
          1,
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    close: () => close(),
  } satisfies RateLimiter & { close(): void };
  return limiter;
}
