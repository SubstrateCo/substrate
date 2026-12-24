import type { DatabaseExecutor } from "../core/executor";
import { contactTables } from "../features/workspace-schema/runtime-readiness";
import { sql } from "drizzle-orm";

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
  await db.execute(sql`GRANT SELECT ON public.workspace_schemas, public.actors, public.user_agents,
    public.member, public.organization_apps TO ${role}`);
  await db.execute(
    sql`GRANT SELECT, INSERT, DELETE ON public.organization, public.entities TO ${role}`,
  );
  await db.execute(sql`GRANT SELECT, INSERT, UPDATE (revision, write_revision, retired_field_ids)
    ON public.object_extension_schemas TO ${role}`);
  await db.execute(
    sql`GRANT SELECT, INSERT, UPDATE (definition) ON public.object_extension_fields TO ${role}`,
  );
  await db.execute(sql`GRANT SELECT, INSERT ON public.object_extension_values TO ${role}`);
  await db.execute(
    sql`GRANT SELECT, INSERT, DELETE ON public.object_extension_references TO ${role}`,
  );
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
}
