import { rateLimitScript } from "./script";
import type { RatePolicy } from "./types";
import { Clock, Effect, Exit, Schema } from "effect";
import { createHash } from "node:crypto";

interface RateLimitClient {
  connect(): Promise<void>;
  // eslint-disable-next-line deslop/no-unknown-returns -- Raw Redis data is decoded before it becomes a decision.
  send(command: string, args: string[]): Promise<unknown>;
  close(): void;
}

export class RateLimitStoreError extends Schema.TaggedError<
  RateLimitStoreError,
  { readonly brand: unique symbol }
>()("RateLimitStoreError", { cause: Schema.Defect() }) {}

const decodeDecision = Schema.decodeUnknownEffect(Schema.Tuple([Schema.Finite, Schema.Finite]));
const rateLimitScriptSha = createHash("sha1").update(rateLimitScript).digest("hex");

function isNoScript(error: unknown) {
  return error instanceof Error && error.message.includes("NOSCRIPT");
}

export function createRateLimitStore(
  options: { prefix: string; timeoutMs?: number },
  createClient: () => RateLimitClient,
) {
  type Connection = { client: RateLimitClient; ready: Promise<void>; closed: boolean };
  let connection: Connection | undefined;
  let lastWarning = -Infinity;
  function connect() {
    if (!connection) {
      const client = createClient();
      try {
        connection = { client, ready: client.connect(), closed: false };
      } catch (error) {
        client.close();
        throw error;
      }
    }
    return connection;
  }
  function close(current = connection) {
    if (current === connection) connection = undefined;
    if (current && !current.closed) {
      current.closed = true;
      current.client.close();
    }
  }
  const consume = Effect.fnUntraced(function* (
    policy: RatePolicy,
    subject: readonly string[],
    cost = 1,
  ) {
    if (!Number.isInteger(cost) || cost < 1) throw new Error("Invalid rate-limit cost.");
    if (!Number.isFinite(policy.capacity) || policy.capacity < 1)
      throw new Error("Invalid rate-limit capacity.");
    const interval =
      policy.kind === "bucket" ? policy.refillPerSecond : policy.windowSeconds * 1000;
    if (!Number.isFinite(interval) || interval <= 0)
      throw new Error("Invalid rate-limit interval.");
    const digest = createHash("sha256").update(JSON.stringify(subject)).digest("hex");
    const key = `${options.prefix}:${policy.name}:${digest}`;
    let acquired: Connection | undefined;
    return yield* Effect.gen(function* () {
      const current = yield* Effect.try({
        try: connect,
        catch: (cause) => new RateLimitStoreError({ cause }),
      });
      acquired = current;
      yield* Effect.tryPromise({
        try: () => current.ready,
        catch: (cause) => new RateLimitStoreError({ cause }),
      });
      if (current.closed)
        return yield* new RateLimitStoreError({ cause: new Error("Admission connection closed") });
      const args = [
        "1",
        key,
        policy.kind,
        String(policy.capacity),
        String(interval),
        String(cost),
      ];
      const result = yield* Effect.tryPromise({
        try: async () => {
          try {
            return await current.client.send("EVALSHA", [rateLimitScriptSha, ...args]);
          } catch (error) {
            if (!isNoScript(error)) throw error;
            return await current.client.send("EVAL", [rateLimitScript, ...args]);
          }
        },
        catch: (cause) => new RateLimitStoreError({ cause }),
      });
      const [allowed, retryMs] = yield* decodeDecision(result).pipe(
        Effect.mapError((cause) => new RateLimitStoreError({ cause })),
      );
      return { allowed: allowed === 1, retryAfterSeconds: Math.ceil(retryMs / 1000) };
    }).pipe(
      Effect.timeoutOrElse({
        duration: options.timeoutMs ?? 1_000,
        orElse: () =>
          Effect.fail(new RateLimitStoreError({ cause: new Error("Admission deadline exceeded") })),
      }),
      // Interrupting a Promise does not cancel Redis I/O. Discard that connection, without retry.
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : Effect.sync(() => {
              if (acquired) close(acquired);
            }),
      ),
      Effect.tapError(() =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          if (now - lastWarning >= 30_000) {
            lastWarning = now;
            console.warn("Rate-limit store unavailable", policy.name);
          }
        }),
      ),
    );
  });
  return { consume, close: () => close() };
}
