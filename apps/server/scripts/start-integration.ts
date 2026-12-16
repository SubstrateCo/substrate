import { createDatabase } from "@substrate/database/trusted";

import { resetDatabase, superviseServers } from "./api-servers";
import { offlineBillingEnvironment } from "./offline-billing";
import { testEnvironment } from "./test-environment";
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

await resetDatabase(connectionString);

const realtimeChannel = `${process.env.REALTIME_CHANNEL}:integration:${crypto.randomUUID()}`;
const servers = origins.map((origin) =>
  Bun.spawn(["bun", "--preload", "./scripts/integration-mcp-egress.ts", "src/main.ts"], {
    cwd: `${import.meta.dir}/..`,
    // Integration servers never call live third-party hosts.
    env: {
      ...process.env,
      ...testEnvironment,
      ...offlineBillingEnvironment,
      SERVER_PORT: new URL(origin).port,
      SUBSTRATE_API_URL: origin,
      SUBSTRATE_CLIENT_IP_SOURCE: "railway",
      REALTIME_CHANNEL: realtimeChannel,
      SKILLS_CATALOG_URL: "http://skills-catalog.invalid",
      SUBSTRATE_FETCH_LINK_TITLES: "0",
    },
    stdout: "ignore",
    stderr: "inherit",
  }),
);
await superviseServers(servers, origins, "integration");
// Playwright stores the named group in process.env.INTEGRATION_API_URLS for its workers.
console.log(`Integration API ready on ${origins.join(",")}`);
