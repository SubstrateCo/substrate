import { createDatabase } from "../client";
import { testDatabase } from "./database/connection";
import { testDatabaseURL } from "./database/environment";
import { createPurgeRole } from "./workspace-runtime";
import { afterEach, beforeEach } from "bun:test";
import { sql } from "drizzle-orm";

/** A separate pool keeps real purge commits visible to the fixture owner. */
export async function createPurgeRuntime() {
  const name = `purge_${crypto.randomUUID().replaceAll("-", "")}`;
  const role = sql.identifier(name);
  const url = testDatabaseURL();
  url.searchParams.set("role", name);
  await createPurgeRole(testDatabase, name);
  const pool = createDatabase({ connectionString: url.href });
  return {
    db: pool.db,
    role,
    async close() {
      await pool.close();
      await testDatabase.transaction(async (tx) => {
        await tx.execute(sql`DROP OWNED BY ${role}`);
        await tx.execute(sql`DROP ROLE ${role}`);
      });
    },
  };
}

export function setupPurgeRuntime() {
  let runtime: Awaited<ReturnType<typeof createPurgeRuntime>> | undefined;
  beforeEach(async () => {
    runtime = await createPurgeRuntime();
  });
  afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
  });
  return () => runtime!;
}
