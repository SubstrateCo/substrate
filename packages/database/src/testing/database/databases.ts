import { createDatabase } from "../../client";
import { migrateDatabase } from "../../migrations";
import { testDatabaseURL } from "./environment.ts";
import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const migrationsFolder = fileURLToPath(new URL("../../../migrations", import.meta.url));

/** Names the migrated template after the migration files, so a run reuses the last run's template. */
function templateName() {
  const hash = createHash("sha256");
  const files = readdirSync(migrationsFolder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  for (const file of files) {
    hash.update(relative(migrationsFolder, file));
    hash.update(readFileSync(file));
  }
  return `substrate_template_${hash.digest("hex").slice(0, 24)}_test`;
}

export async function settleDatabaseOperations(operations: PromiseLike<unknown>[]) {
  const results = await Promise.allSettled(operations);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

export async function createTestDatabases(count: number) {
  const base = testDatabaseURL();
  const admin = postgres(base.href, { max: Math.min(count, 4) });
  const names: string[] = [];
  const workers: string[] = [];
  const close = async () => {
    try {
      await settleDatabaseOperations(
        names.map((name) => admin`DROP DATABASE ${admin(name)} WITH (FORCE)`),
      );
    } finally {
      await admin.end();
    }
  };
  const connection = (name: string) => {
    const url = new URL(base);
    url.pathname = `/${name}`;
    return url.href;
  };
  try {
    const prefix = `substrate_${crypto.randomUUID().replaceAll("-", "")}`;
    const template = templateName();
    const ownedTemplate = async () => {
      const [row] =
        await admin`SELECT datdba = current_user::regrole::oid AS owned FROM pg_database WHERE datname = ${template}`;
      if (row && !row.owned) throw new Error(`Test template ${template} belongs to another role.`);
      return !!row;
    };
    const cached = await ownedTemplate();
    if (!cached) {
      const building = `${prefix}_template_test`;
      await admin`CREATE DATABASE ${admin(building)}`;
      names.push(building);
      const migration = createDatabase({
        connectionString: connection(building),
        maxConnections: 1,
      });
      try {
        await migration.db.execute(sql`SET client_min_messages TO WARNING`);
        await migrateDatabase(migration.db);
      } finally {
        // A template cannot be copied or renamed while a session is connected to it.
        await migration.close();
      }
      // Another run may have stored the same template first; then this copy is dropped on close.
      const stored = await admin`ALTER DATABASE ${admin(building)} RENAME TO ${admin(template)}`
        .then(() => true)
        .catch(async (error) => {
          if (
            error instanceof postgres.PostgresError &&
            error.code === "42P04" &&
            (await ownedTemplate())
          )
            return false;
          throw error;
        });
      if (stored) {
        names.pop();
        // Templates of older migrations are no longer used. One that is being copied stays.
        const stale = await admin`
          SELECT datname FROM pg_database
          WHERE datdba = current_user::regrole::oid AND datname <> ${template}
            AND datname ~ '^substrate_template_[0-9a-f]{24}_test$'`;
        await settleDatabaseOperations(
          stale.map(({ datname }) =>
            admin`DROP DATABASE IF EXISTS ${admin(datname)}`.catch((error) => {
              if (!(error instanceof postgres.PostgresError && error.code === "55006")) throw error;
            }),
          ),
        );
      }
    }
    await settleDatabaseOperations(
      Array.from({ length: count }, async (_, shard) => {
        const name = `${prefix}_${shard}_test`;
        await admin`CREATE DATABASE ${admin(name)} TEMPLATE ${admin(template)}`;
        names.push(name);
        workers[shard] = name;
        // Tests never need a commit to survive a crash, so no commit waits for its WAL flush.
        await admin`ALTER DATABASE ${admin(name)} SET synchronous_commit = off`;
        // Planning costs more than running most test queries on tiny tables. A prepared statement
        // reuses its first plan; results do not change. EXPLAIN with parameters still plans them.
        await admin`ALTER DATABASE ${admin(name)} SET plan_cache_mode = force_generic_plan`;
        await admin`ALTER DATABASE ${admin(name)} SET jit = off`;
      }),
    );
  } catch (error) {
    await close();
    throw error;
  }
  return { connections: workers.map(connection), close };
}
