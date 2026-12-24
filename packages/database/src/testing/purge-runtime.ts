import { createDatabase } from "../client";
import { contactTables } from "../features/workspace-schema/runtime-readiness";
import { testDatabase } from "./database/connection";
import { testDatabaseURL } from "./database/environment";
import { grantRepository } from "./workspace-runtime";
import { afterEach, beforeEach } from "bun:test";
import { sql } from "drizzle-orm";

/** A separate pool keeps real purge commits visible to the fixture owner. */
export async function createPurgeRuntime() {
  const name = `purge_${crypto.randomUUID().replaceAll("-", "")}`;
  const role = sql.identifier(name);
  const url = testDatabaseURL();
  url.searchParams.set("role", name);
  await testDatabase.transaction(async (tx) => {
    await tx.execute(sql`CREATE ROLE ${role} NOLOGIN`);
    await grantRepository(tx, role);
    await tx.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`);
    await tx.execute(
      sql`SELECT public.grant_workspace_runtime(organization_id) FROM public.workspace_schemas`,
    );
    // Preserve the exact catalog, registry and legacy grants from grantRepository.
    const shared = await tx.execute<{ tablename: string }>(sql`
      SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public'
        AND tablename NOT IN ('workspace_schemas', 'projects', 'tasks')
        AND tablename <> ALL(${sql.param([...contactTables])}::text[])
        AND NOT starts_with(tablename, 'object_extension_')`);
    await tx.execute(sql`GRANT SELECT, INSERT, UPDATE, DELETE ON
      ${sql.join(
        shared.map(({ tablename }) => sql.identifier(tablename)),
        sql`, `,
      )} TO ${role}`);
    await tx.execute(sql`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  });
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
