import { createDatabase, migrateDatabase } from "@substrate/database/trusted";

import {
  createPurgeRole,
  grantRepository,
} from "../../../packages/database/src/testing/workspace-runtime";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function expectedMigrationCount() {
  const journalPath = resolve(
    import.meta.dir,
    "../../../packages/database/migrations/meta/_journal.json",
  );
  const journal: { entries: unknown[] } = JSON.parse(readFileSync(journalPath, "utf8"));
  return journal.entries.length;
}

export function needsTestMigration(applied: number, expected: number) {
  if (applied > expected)
    throw new Error(
      `Test database has ${applied} migrations, but this checkout has ${expected}. Use a fresh test database.`,
    );
  return applied < expected;
}

/** Migrates a dedicated test database and empties its application tables. */
export async function resetDatabase(connectionString: string) {
  if (process.env.NODE_ENV !== "test" || !new URL(connectionString).pathname.endsWith("_e2e_test"))
    throw new Error("Expected a disposable API test database.");
  const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
  try {
    const expected = expectedMigrationCount();
    let needsMigrate = true;
    try {
      const rows = await db.execute<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`,
      );
      needsMigrate = needsTestMigration(rows.at(0)?.count ?? 0, expected);
    } catch (error) {
      if (!(error instanceof Error && missingMigrationTable(error))) throw error;
    }
    if (needsMigrate) await migrateDatabase(db);
    // Drop custom storage through its catalog trigger before releasing workspace schemas.
    await db.execute(sql`DELETE FROM public.table_row_references`);
    await db.execute(sql`DELETE FROM public.data_tables`);
    // TRUNCATE skips the row trigger that drops bound schemas. Release DDL locks between batches.
    for (;;) {
      const removed =
        await db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id IN (
        SELECT organization_id FROM public.workspace_schemas LIMIT 20)`);
      if (removed.count < 20) break;
    }
    // Reset only application tables; Drizzle keeps its migration history in its own schema.
    await db.execute(sql`
      DO $$ DECLARE tables text;
      BEGIN
        SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO tables
        FROM pg_tables WHERE schemaname = 'public';
        IF tables IS NOT NULL THEN EXECUTE 'TRUNCATE ' || tables || ' CASCADE'; END IF;
      END $$;
    `);
    // All API workers share one designation for the lifetime of this disposable database.
    const [current] = await db.execute<{ role: string | null }>(
      sql`SELECT public.workspace_runtime_role() AS role`,
    );
    if (!current) throw new Error("Missing workspace runtime role query result.");
    // Reused test databases need the same fixture grants as a fresh database.
    if (current.role) await grantRepository(db, sql.identifier(current.role));
    else await createPurgeRole(db, `purge_${crypto.randomUUID().replaceAll("-", "")}`);
  } finally {
    await close();
  }
}

export function missingMigrationTable(error: Error) {
  const cause = error.cause ?? error;
  return (
    cause instanceof Error && "code" in cause && (cause.code === "3F000" || cause.code === "42P01")
  );
}

export function validateStackOrigins(api: string[], web: string[]) {
  if (
    api.length !== web.length ||
    [...api, ...web].some((value) => {
      const url = URL.parse(value);
      return (
        !url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
      );
    })
  )
    throw new Error("E2E_API_URLS and E2E_WEB_URLS must list one origin for each stack.");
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
