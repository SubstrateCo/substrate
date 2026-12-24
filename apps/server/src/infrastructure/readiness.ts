import type { Database } from "@substrate/database/trusted";

import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

export async function pingDatabase(db: Database) {
  await db.execute(sql`SELECT 1`);
}

class DatabaseReadinessError extends Schema.TaggedError<
  DatabaseReadinessError,
  { readonly brand: unique symbol }
>()("DatabaseReadinessError", {}) {
  override get message() {
    return "Database readiness check failed";
  }
}

export const databaseReadiness = Effect.fn("databaseReadiness")(function* (options: {
  production: boolean;
  assertRuntime: () => Promise<void>;
  ping: () => Promise<void>;
}) {
  if (options.production) {
    yield* Effect.tryPromise({
      try: options.assertRuntime,
      catch: () => new DatabaseReadinessError(),
    });
  }

  return createReadinessProbe(options.ping);
});

// A public probe must not queue more queries while the pool is unavailable.
export function createReadinessProbe(ping: () => Promise<void>) {
  let pending: Promise<boolean> | undefined;
  return () => {
    pending ??= new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 2_000);
      void ping().then(
        () => finish(true),
        () => finish(false),
      );
      function finish(available: boolean) {
        clearTimeout(timer);
        pending = undefined;
        resolve(available);
      }
    });
    return pending;
  };
}
