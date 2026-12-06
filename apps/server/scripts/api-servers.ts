import { createDatabase, migrateDatabase } from "@substrate/database/trusted";

import { sql } from "drizzle-orm";

/** Migrates a dedicated test database and empties its application tables. */
export async function resetDatabase(connectionString: string) {
  const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
  try {
    await migrateDatabase(db);
    // Reset only application tables; Drizzle keeps its migration history in its own schema.
    await db.execute(sql`
      DO $$ DECLARE tables text;
      BEGIN
        SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO tables
        FROM pg_tables WHERE schemaname = 'public';
        IF tables IS NOT NULL THEN EXECUTE 'TRUNCATE ' || tables || ' CASCADE'; END IF;
      END $$;
    `);
  } finally {
    await close();
  }
}

/**
 * Stops the servers when this process ends, ends this process when a server exits, and resolves
 * once every origin answers its health check.
 */
export async function superviseServers(servers: Bun.Subprocess[], origins: string[], name: string) {
  const stop = () => {
    for (const server of servers) server.kill();
  };
  process.once("exit", stop);
  process.once("SIGINT", () => process.exit(0));
  process.once("SIGTERM", () => process.exit(0));
  for (const server of servers)
    void server.exited.then((code) => {
      console.error(`An ${name} API server exited with code ${code}.`);
      process.exit(1);
    });
  await Promise.all(origins.map(ready));
}

async function ready(origin: string) {
  for (;;) {
    try {
      if ((await fetch(`${origin}/api/auth/ok`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(50);
  }
}
