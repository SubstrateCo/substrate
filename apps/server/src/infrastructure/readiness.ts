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

export function createReadinessProbe(ping: () => Promise<void>) {
  let pending: Promise<boolean> | undefined;
  const probe = Effect.tryPromise({
    try: async () => {
      try {
        await ping();
      } finally {
        // A timeout ends the public wait, but only the database can finish the query.
        pending = undefined;
      }
    },
    catch: () => new DatabaseReadinessError(),
  }).pipe(Effect.timeout("2 seconds"), Effect.isSuccess);

  return () => {
    // Publish the shared result before ping can throw synchronously.
    pending ??= Promise.resolve().then(() => Effect.runPromise(probe));
    return pending;
  };
}
