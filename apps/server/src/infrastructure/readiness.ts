import { assertWorkspaceRuntimeReady, type Database } from "@substrate/database/trusted";

import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

class DatabaseReadinessError extends Schema.TaggedError<
  DatabaseReadinessError,
  { readonly brand: unique symbol }
>()("DatabaseReadinessError", {}) {
  override get message() {
    return "Database readiness check failed";
  }
}

export const databaseReadiness = Effect.fn("databaseReadiness")(function* (
  db: Database,
  production: boolean,
  meetingAnalyticsRole?: string,
) {
  if (production) {
    yield* Effect.tryPromise({
      try: () => assertWorkspaceRuntimeReady(db, meetingAnalyticsRole ?? null),
      catch: () => new DatabaseReadinessError(),
    });
  }

  return createReadinessProbe(async () => {
    await db.execute(sql`SELECT 1`);
  });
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
