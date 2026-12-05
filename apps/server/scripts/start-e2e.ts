import { createDatabase, migrateDatabase } from "@substrate/database/trusted";

import { startSkillsCatalogStub } from "./skills-catalog-stub";
import { sql } from "drizzle-orm";

// Starts one API server for each E2E stack, all on one database. One Bun server saturates its
// single JavaScript thread under the suite's load, so Playwright workers spread over the stacks.
// E2E_API_URLS and E2E_WEB_URLS list the stacks in the same order; each server trusts and links
// to the web origin of its own stack.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith("_e2e_test"))
  throw new Error("E2E requires a dedicated database ending in _e2e_test.");
if (process.env.NODE_ENV !== "test") throw new Error("E2E requires NODE_ENV=test.");

const apiURLs = (process.env.E2E_API_URLS ?? process.env.SUBSTRATE_API_URL ?? "").split(",");
const webURLs = (process.env.E2E_WEB_URLS ?? process.env.SUBSTRATE_WEB_URL ?? "").split(",");
if (apiURLs.length !== webURLs.length || apiURLs.some((url) => !URL.canParse(url)))
  throw new Error("E2E_API_URLS and E2E_WEB_URLS must list one origin for each stack.");

const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
try {
  await migrateDatabase(db);
  // The dedicated E2E servers never reuse a running server or the unit-test database.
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

// Every server uses the local catalog, and never looks up or fetches the public pages that
// specs link to.
const catalog = startSkillsCatalogStub();
const servers = apiURLs.map((apiURL, index) =>
  Bun.spawn(["bun", "src/main.ts"], {
    cwd: `${import.meta.dir}/..`,
    env: {
      ...process.env,
      SUBSTRATE_API_URL: apiURL,
      SUBSTRATE_WEB_URL: webURLs[index],
      SKILLS_CATALOG_URL: catalog.url.origin,
      SUBSTRATE_FETCH_LINK_TITLES: "0",
    },
    stdout: "inherit",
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
    console.error(`An E2E API server exited with code ${code}.`);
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
await Promise.all(apiURLs.map(ready));
console.log(`E2E API ready on ${apiURLs.join(",")}`);
