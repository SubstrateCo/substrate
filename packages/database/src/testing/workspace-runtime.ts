import { createDatabase } from "../client";
import type { DatabaseExecutor } from "../core/executor";
import { sharedColumns, sharedTables } from "../features/workspace-schema/runtime-access";
import { assertWorkspaceRuntimeReady } from "../features/workspace-schema/runtime-readiness";
import { testDatabaseURL } from "./database/environment";
import { sql } from "drizzle-orm";

/** Startup must authenticate as the restricted role, even in a migration fixture. */
export function runtimeLogin() {
  const login = testDatabaseURL();
  const name = `runtime_${crypto.randomUUID().replaceAll("-", "")}`;
  const role = sql.identifier(name);
  login.username = name;
  login.password = crypto.randomUUID();
  return {
    name,
    role,
    create: async (owner: DatabaseExecutor) => {
      const [row] = await owner.execute<{ database: string }>(
        sql`SELECT current_database() AS database`,
      );
      login.pathname = `/${row!.database}`;
      // Role DDL accepts literals only. The password is a generated UUID.
      await owner.execute(
        sql`CREATE ROLE ${role} LOGIN PASSWORD ${sql.raw(`'${login.password}'`)}`,
      );
    },
    startup: async () => {
      const runtime = createDatabase({ connectionString: login.href, maxConnections: 1 });
      try {
        await assertWorkspaceRuntimeReady(runtime.db);
      } finally {
        await runtime.close();
      }
    },
  };
}

/** Shared-table grants for disposable lifecycle and catalog tests only. */
export async function grantRepository(
  db: DatabaseExecutor,
  role: ReturnType<typeof sql.identifier>,
) {
  await db.execute(sql`GRANT SELECT (organization_id) ON public.projects, public.tasks,
    public.contacts, public.companies, public.contact_interactions, public.contact_identifiers,
    public.contact_urls, public.contact_addresses, public.contact_affiliations,
    public.interaction_participants TO ${role}`);
  await db.execute(
    sql`GRANT SELECT (parent_task_entity_id, project_entity_id) ON public.tasks TO ${role}`,
  );
  for (const [operations, tables] of Object.entries(sharedTables)) {
    const targets = tables.map((name) => sql`public.${sql.identifier(name)}`);
    await db.execute(sql`GRANT ${sql.raw(operations)} ON ${sql.join(targets, sql`, `)} TO ${role}`);
  }
  for (const [table, operation, columns] of sharedColumns) {
    const names = sql.join(
      columns.map((name) => sql.identifier(name)),
      sql`, `,
    );
    await db.execute(
      sql`GRANT ${sql.raw(operation)} (${names}) ON public.${sql.identifier(table)} TO ${role}`,
    );
  }
}

/** Only for disposable databases. Preserve the catalog, registry and legacy ACLs. */
export async function createPurgeRole(db: DatabaseExecutor, name: string) {
  const role = sql.identifier(name);
  await db.transaction(async (tx) => {
    await tx.execute(sql`CREATE ROLE ${role} NOLOGIN`);
    await grantRepository(tx, role);
    await tx.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`);
    await tx.execute(
      sql`SELECT public.grant_workspace_runtime(organization_id) FROM public.workspace_schemas`,
    );
  });
}
