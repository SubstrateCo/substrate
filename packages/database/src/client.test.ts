import { createDatabase, preparationPolicy } from "./client";
import { organization } from "./schema";
import { testDatabase } from "./testing/database/connection";
import { testDatabaseURL } from "./testing/database/environment";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

test("database connections use UTC for SQL time zone operations", async () => {
  const rows = await testDatabase.execute(sql`SHOW TIME ZONE`);
  expect(rows[0]?.TimeZone).toBe("UTC");
});

test("idle read-only connections close after a minute; the main pool keeps its connections", async () => {
  const url = testDatabaseURL().href;
  const readOnly = createDatabase({ connectionString: url, maxConnections: 1, readOnly: true });
  const main = createDatabase({ connectionString: url, maxConnections: 1 });
  try {
    // Baseline: the read-only pool kept every connection it opened (postgres.js default 0).
    expect(readOnly.db.$client.options.idle_timeout).toBe(60);
    expect(main.db.$client.options.idle_timeout).toBe(0);
    const [setting] = await readOnly.db.execute(sql`SHOW default_transaction_read_only`);
    expect(setting?.default_transaction_read_only).toBe("on");
    for (const pool of [main, readOnly]) {
      const [jit] = await pool.db.execute<{ setting: string; source: string }>(
        sql`SELECT setting, source FROM pg_settings WHERE name = 'jit'`,
      );
      // Startup packet sets `source = 'client'`, overriding a production database's `jit = on`.
      expect(jit).toEqual({ setting: "off", source: "client" });
    }
  } finally {
    await Promise.all([readOnly.close(), main.close()]);
  }
});

/** Runs `use` on a pool of one connection, so session state such as prepared statements is visible. */
async function onOneConnection(
  use: (db: ReturnType<typeof createDatabase>["db"]) => Promise<void>,
) {
  const { db, close } = createDatabase({
    connectionString: testDatabaseURL().href,
    maxConnections: 1,
  });
  try {
    await use(db);
  } finally {
    await close();
  }
}

test("Drizzle queries run again are prepared on their connection, also in transactions", async () => {
  await onOneConnection(async (db) => {
    const read = db.select().from(organization).where(eq(organization.id, "missing"));
    await read;
    await read;
    const once = db.select().from(organization).where(eq(organization.name, "missing"));
    await once;
    const { inTransaction, statements } = await db.transaction(async (tx) => {
      const query = tx.select().from(organization).where(eq(organization.slug, "missing"));
      await query;
      await query;
      const rows = await tx.execute<{ statement: string }>(
        sql`SELECT statement FROM pg_prepared_statements`,
      );
      return { inTransaction: query.toSQL().sql, statements: rows.map((row) => row.statement) };
    });
    expect(statements).toContain(read.toSQL().sql);
    expect(statements).toContain(inTransaction);
    expect(statements).not.toContain(once.toSQL().sql);
  });
});

test("the preparation policy stops admitting texts at its budget but keeps those it admitted", () => {
  const prepare = preparationPolicy(10);
  const short = "select $1";
  const long = "select $1, $2";
  expect([prepare(short), prepare(short), prepare(short)]).toEqual([false, true, true]);
  expect([prepare(long), prepare(long)]).toEqual([false, false]);
  expect(prepare(short)).toBe(true);
});

test("a query without parameters runs every statement it holds, as migrations need", async () => {
  await onOneConnection(async (db) => {
    await db.execute(
      sql.raw("CREATE TEMP TABLE several (n int); INSERT INTO several VALUES (1), (2);"),
    );
    const [row] = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM several WHERE n > ${0}`,
    );
    expect(row?.count).toBe(2);
  });
});
