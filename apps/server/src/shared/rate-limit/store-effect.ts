import { rateLimitScript } from "./script";
import type { RatePolicy } from "./types";
import { Clock, Effect, Schema } from "effect";
import { createHash } from "node:crypto";

interface RateLimitClient {
  connect(): Promise<void>;
  // oxlint-disable-next-line deslop/no-unknown-returns -- Raw Redis data is decoded before it becomes a decision.
  send(command: string, args: string[]): Promise<unknown>;
  close(): void;
}

export class RateLimitStoreError extends Schema.TaggedError<
  RateLimitStoreError,
  { readonly brand: unique symbol }
>()("RateLimitStoreError", { cause: Schema.Defect() }) {}

const decodeDecision = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Tuple([Schema.Literal(1), Schema.Literal(0)]),
    Schema.Tuple([Schema.Literal(0), Schema.Int.check(Schema.isGreaterThan(0))]),
  ]),
);
const rateLimitScriptSha = createHash("sha1").update(rateLimitScript).digest("hex");

function storeError(cause: unknown) {
  return new RateLimitStoreError({ cause });
}

export function createRateLimitStore(
  options: { prefix: string; timeoutMs?: number },
  createClient: () => RateLimitClient,
) {
  type Connection = { client: RateLimitClient; ready: Promise<void> };
  let connection: Connection | undefined;
  let nextWarning = -Infinity;
  function connect() {
    if (!connection) {
      const client = createClient();
      try {
        connection = { client, ready: client.connect() };
      } catch (error) {
        client.close();
        throw error;
      }
    }
    return connection;
  }
  function close() {
    const current = connection;
    connection = undefined;
    current?.client.close();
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
      const current = yield* Effect.try({ try: connect, catch: storeError });
      acquired = current;
      yield* Effect.tryPromise({ try: () => current.ready, catch: storeError });
      const args = ["1", key, policy.kind, String(policy.capacity), String(interval), String(cost)];
      const send = (command: string, script: string) =>
        Effect.tryPromise({
          try: () => {
            if (current !== connection) throw new Error("Admission connection closed");
            return current.client.send(command, [script, ...args]);
          },
          catch: storeError,
        });
      const result = yield* send("EVALSHA", rateLimitScriptSha).pipe(
        Effect.catchIf(
          ({ cause }) => cause instanceof Error && /^NOSCRIPT\b/.test(cause.message),
          () => send("EVAL", rateLimitScript),
        ),
      );
      const [allowed, retryMs] = yield* decodeDecision(result).pipe(Effect.mapError(storeError));
      return { allowed: allowed === 1, retryAfterSeconds: Math.ceil(retryMs / 1000) };
    }).pipe(
      Effect.timeoutOrElse({
        duration: options.timeoutMs ?? 1_000,
        orElse: () => Effect.fail(storeError(new Error("Admission deadline exceeded"))),
      }),
      // Interrupting a Promise does not cancel Redis I/O. Discard that connection, without retry.
      Effect.onError(() =>
        Effect.sync(() => {
          if (acquired === connection) close();
        }),
      ),
      Effect.tapError(() =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          if (now < nextWarning) return;
          nextWarning = now + 30_000;
          console.warn("Rate-limit store unavailable", policy.name);
        }),
      ),
    );
  });
  return { consume, close };
}
