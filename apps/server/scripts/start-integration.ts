import { createDatabase, migrateDatabase } from "@substrate/database/trusted";

import { sql } from "drizzle-orm";

// Starts several API servers on one dedicated database for the request-only integration suite.
// One Bun server saturates its single JavaScript thread under the suite's load, so Playwright
// workers spread over the instances. All instances trust the first instance's origin.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith("_e2e_test"))
  throw new Error("Integration tests require a dedicated database ending in _e2e_test.");
if (process.env.NODE_ENV !== "test") throw new Error("Integration tests require NODE_ENV=test.");

const first = new URL(process.env.SUBSTRATE_WEB_URL ?? "");
const instances = Number(process.env.INTEGRATION_INSTANCES ?? 1);
const origins = Array.from(
  { length: instances },
  (_, index) => `${first.protocol}//${first.hostname}:${Number(first.port) + index}`,
);

// The compose service creates only the E2E database, and its storage does not survive a restart.
const name = new URL(connectionString).pathname.slice(1);
const maintenanceURL = new URL(connectionString);
maintenanceURL.pathname = "/postgres";
const maintenance = createDatabase({ connectionString: maintenanceURL.href, maxConnections: 1 });
try {
  const existing = await maintenance.db.execute(
    sql`SELECT 1 FROM pg_database WHERE datname = ${name}`,
  );
  if (existing.length === 0)
    await maintenance.db.execute(sql`CREATE DATABASE ${sql.identifier(name)}`);
} finally {
  await maintenance.close();
}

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

const servers = origins.map((origin) =>
  Bun.spawn(["bun", "src/main.ts"], {
    cwd: `${import.meta.dir}/..`,
    // Integration servers never call live third-party hosts.
    env: {
      ...process.env,
      SUBSTRATE_API_URL: origin,
      SKILLS_CATALOG_URL: "http://skills-catalog.invalid",
      SUBSTRATE_FETCH_LINK_TITLES: "0",
    },
    stdout: "ignore",
    stderr: "inherit",
  }),
);
const stop = () => {
  for (const server of servers) server.kill();
};
process.once("exit", stop);
process.once("SIGINT", () => process.exit(0));
process.once("SIGTERM", () => process.exit(0));
for (const server of servers)
  void server.exited.then((code) => {
    console.error(`An integration API server exited with code ${code}.`);
    process.exit(1);
  });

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
await Promise.all(origins.map(ready));
// Playwright stores the named group in process.env.INTEGRATION_API_URLS for its workers.
console.log(`Integration API ready on ${origins.join(",")}`);
