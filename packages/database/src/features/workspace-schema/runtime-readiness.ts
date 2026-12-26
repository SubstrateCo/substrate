import type { Database, DatabaseExecutor } from "../../core/executor";
import { customTableStorageReady } from "../tables/storage/readiness";
import { sharedAccess } from "./runtime-access";
import { sql } from "drizzle-orm";

export type Runtime =
  | { status: "pre-0107" | "unsafe" | "unconfigured" }
  | { status: "configured"; role: string; oid: number };

export type RuntimeAcl = "pre-0107" | "unsafe" | "unconfigured" | "missing" | "safe";

export const contactTables = [
  "contacts",
  "contact_identifiers",
  "contact_addresses",
  "contact_urls",
  "companies",
  "contact_affiliations",
] as const;
const tables = ["projects", "tasks", ...contactTables];

export async function inspectRuntime(
  db: DatabaseExecutor,
  caller: "owner" | "runtime",
  analyticsRole: string | null = process.env.MEETING_ANALYTICS_ROLE ?? null,
): Promise<Runtime> {
  const [installation] = await db.execute(sql`
    SELECT (w.relowner = current_user::regrole) = ${caller === "owner"}
      AND EXISTS (
        SELECT FROM pg_catalog.pg_attribute WHERE attrelid = 'public.entities'::regclass
          AND attname = 'workspace_level' AND atttypid = 'public.permission_level'::regtype
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_namespace n, LATERAL aclexplode(n.nspacl) a
        WHERE n.nspname = 'public' AND a.privilege_type = 'CREATE'
          AND a.grantee NOT IN (n.nspowner, w.relowner)
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_default_acl d, LATERAL aclexplode(d.defaclacl) a
        WHERE d.defaclrole = w.relowner AND d.defaclobjtype IN ('r','n')
          AND d.defaclnamespace = 0 AND a.grantee <> w.relowner
      )
      AND NOT EXISTS (
        SELECT FROM (VALUES
          ('organization','provision_workspace','provision_new_workspace'),
          ('workspace_schemas','drop_workspace_contacts','drop_workspace_contacts'),
          ('workspace_schemas','drop_workspace','drop_workspace_schema'),
          ('object_extension_fields','guard_workspace_field','guard_workspace_field'),
          ('object_extension_fields','add_workspace_fields','add_workspace_fields'),
          ('data_tables','provision_custom_table_storage','provision_custom_table_storage'),
          ('data_tables','drop_custom_table_storage','drop_custom_table_storage'),
          ('data_tables','guard_custom_table_identity','guard_custom_table_catalog'),
          ('table_columns','guard_custom_table_field','guard_custom_table_catalog'),
          ('table_columns','add_custom_table_fields','add_custom_table_fields'),
          ('table_columns','drop_custom_table_field','drop_custom_table_field'),
          ('entities','workspace_entity_insert','route_workspace_key'),
          ('entities','workspace_entity_update','route_workspace_key'),
          ('entities','workspace_entity_delete','remove_workspace_keys'),
          ('actors','workspace_actor_insert','route_workspace_key'),
          ('actors','workspace_actor_update','route_workspace_key'),
          ('actors','workspace_actor_delete','remove_workspace_keys')
        ) expected(tbl, trigger_name, fn)
        WHERE NOT EXISTS (
          SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid = to_regclass('public.' || expected.tbl)
            AND t.tgname = expected.trigger_name AND t.tgenabled = 'O'
            AND t.tgfoid = to_regprocedure('public.' || expected.fn || '()')
        )
      )
      AND NOT EXISTS (
        SELECT FROM (VALUES
          ('workspace_runtime_role()', false), ('grant_workspace_runtime(text)', false),
          ('workspace_key_schema(text)', false), ('workspace_contacts_present(text,text)', false),
          ('workspace_schema_name(text)', false), ('workspace_contact_tables()', false),
          ('workspace_task_status(text,uuid)', false), ('workspace_due_tasks(text,uuid,date)', false),
          ('guard_workspace_keys()', false), ('guard_workspace_field()', false),
          ('workspace_table_storage(text,uuid)', false), ('guard_custom_table_catalog()', false),
          ('provision_custom_table_storage()', true), ('drop_custom_table_storage()', true),
          ('add_custom_table_fields()', true), ('drop_custom_table_field()', true),
          ('prevent_bound_truncate()', false),
          ('provision_workspace_tables(text,text)', false), ('provision_workspace_contacts(text,text)', false),
          ('route_workspace_key()', true), ('remove_workspace_keys()', true),
          ('provision_new_workspace()', true), ('drop_workspace_contacts()', true),
          ('drop_workspace_schema()', true), ('add_workspace_fields()', true)
        ) f(signature, definer)
        LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure('public.' || f.signature)
        WHERE p.proowner IS DISTINCT FROM w.relowner OR p.prosecdef <> f.definer
          OR NOT coalesce(p.proconfig && ARRAY['search_path=pg_catalog, pg_temp','search_path=pg_catalog'], false)
          OR (f.signature NOT IN ('workspace_runtime_role()', 'workspace_schema_name(text)',
              'workspace_contact_tables()', 'prevent_bound_truncate()', 'workspace_task_status(text,uuid)',
              'workspace_due_tasks(text,uuid,date)') AND EXISTS (
            SELECT FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            WHERE a.grantee <> w.relowner
          ))
      ) AS trusted
    FROM pg_catalog.pg_class w WHERE w.oid = 'public.workspace_schemas'::regclass
  `);
  if (installation?.trusted !== true) return { status: "unsafe" };

  // The owner-approved ACL is the only source of a role. Isolate the helper's
  // permission error so a bad designation still permits read-only inventory.
  try {
    const [row] = await db.transaction((tx) =>
      tx.execute<{
        role: string | null;
        oid: number | null;
        safe: boolean;
      }>(sql`
      WITH choice AS MATERIALIZED (SELECT public.workspace_runtime_role() AS role)
      SELECT choice.role, r.oid, has_schema_privilege(r.oid, 'public', 'USAGE')
        AND has_database_privilege(r.oid, current_database(), 'CONNECT')
        AND NOT has_database_privilege(r.oid, current_database(), 'CONNECT WITH GRANT OPTION')
        AND NOT has_schema_privilege(r.oid, 'public', 'USAGE WITH GRANT OPTION')
        AND NOT EXISTS (
          SELECT FROM pg_catalog.pg_namespace n WHERE n.oid <> pg_my_temp_schema()
            AND has_schema_privilege(r.oid, n.oid, 'CREATE')
        )
        AND has_function_privilege(r.oid, 'public.workspace_schema_name(text)', 'EXECUTE')
        AND has_function_privilege(r.oid, 'public.workspace_task_status(text,uuid)', 'EXECUTE')
        AND has_function_privilege(r.oid, 'public.workspace_due_tasks(text,uuid,date)', 'EXECUTE')
        AND has_column_privilege(r.oid, 'public.tasks', 'parent_task_entity_id', 'SELECT')
        AND has_column_privilege(r.oid, 'public.tasks', 'project_entity_id', 'SELECT')
        AND (${caller === "owner"} OR current_user::regrole = r.oid)
        AND NOT EXISTS (
          SELECT FROM unnest(${sql.param(tables)}::text[]) legacy(tbl)
          LEFT JOIN pg_catalog.pg_class c ON c.oid = to_regclass('public.' || legacy.tbl)
          WHERE c.relowner IS DISTINCT FROM w.relowner OR c.relrowsecurity
            OR NOT has_column_privilege(r.oid, c.oid, 'organization_id', 'SELECT')
            OR EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.grantee <> w.relowner)
            OR EXISTS (
              SELECT FROM pg_catalog.pg_attribute col, LATERAL aclexplode(col.attacl) a
              WHERE col.attrelid = c.oid AND a.grantee <> w.relowner
                AND (a.grantee <> r.oid OR a.is_grantable OR a.privilege_type <> 'SELECT'
                  OR NOT (col.attname = 'organization_id' OR (legacy.tbl = 'tasks'
                    AND col.attname IN ('parent_task_entity_id','project_entity_id'))))
            )
        )
        AND ${sharedAccess(analyticsRole, tables)}
        AND NOT EXISTS (
          SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid OR m.roleid = r.oid
        ) AS safe
      FROM choice
      LEFT JOIN pg_catalog.pg_roles r ON r.rolname = choice.role
      JOIN pg_catalog.pg_class w ON w.oid = 'public.workspace_schemas'::regclass
    `),
    );
    if (row?.role === null) return { status: "unconfigured" };
    if (row?.safe && row.oid !== null)
      return { status: "configured", role: row.role, oid: row.oid };
    return { status: "unsafe" };
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause instanceof Error && "code" in cause && cause.code === "42501")
      return { status: "unsafe" };
    throw error;
  }
}

/** Correlated with the bound namespace n. Inspect every grantee, including PUBLIC
 * and former runtime roles, even on columns or relations outside the manifest. */
export function workspaceAcl(runtime: Runtime) {
  if (runtime.status !== "configured") return sql`${runtime.status}::text`;
  const role = sql`${runtime.oid}::oid`;
  const expected = sql`(${sql.param([...tables])}::text[] || ARRAY(
    SELECT 'obj_' || replace(d.entity_id::text, '-', '') FROM public.data_tables d
    WHERE d.organization_id = o.id))`;
  return sql`CASE
    WHEN n.oid IS NULL THEN 'missing'
    WHEN n.nspowner <> (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'public.workspace_schemas'::regclass)
    OR EXISTS (
      SELECT FROM pg_catalog.pg_class c WHERE c.relnamespace = n.oid
        AND (c.relowner <> n.nspowner OR c.relrowsecurity)
    ) OR EXISTS (
      SELECT FROM aclexplode(n.nspacl) a WHERE a.grantee <> n.nspowner
        AND (a.grantee <> ${role} OR a.privilege_type <> 'USAGE' OR a.is_grantable)
    ) OR EXISTS (
      SELECT FROM pg_catalog.pg_class c, LATERAL aclexplode(c.relacl) a
      WHERE c.relnamespace = n.oid AND a.grantee <> n.nspowner
        AND (a.grantee <> ${role} OR a.is_grantable OR c.relname <> ALL(${expected})
          OR a.privilege_type NOT IN ('SELECT','INSERT','UPDATE','DELETE'))
    ) OR EXISTS (
      SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute col ON col.attrelid = c.oid,
        LATERAL aclexplode(col.attacl) a
      WHERE c.relnamespace = n.oid AND a.grantee <> n.nspowner
    ) THEN 'unsafe'
    WHEN NOT has_schema_privilege(${role}, n.oid, 'USAGE') OR (
      SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace = n.oid AND c.relname = ANY(${expected})
        AND c.relkind = 'r' AND c.relpersistence = 'p'
        AND has_table_privilege(${role}, c.oid, 'SELECT')
        AND has_table_privilege(${role}, c.oid, 'INSERT')
        AND has_table_privilege(${role}, c.oid, 'UPDATE')
        AND has_table_privilege(${role}, c.oid, 'DELETE')
    ) <> cardinality(${expected}) THEN 'missing'
    ELSE 'safe' END`;
}

export const identityValid = sql`EXISTS (
  SELECT FROM pg_catalog.pg_trigger t
  WHERE t.tgrelid = keys.oid AND t.tgenabled = 'O'
    AND t.tgfoid = to_regprocedure('public.guard_workspace_keys()')
) AND 2 = (
  SELECT count(*) FROM pg_catalog.pg_constraint fk
  JOIN pg_catalog.pg_class child ON child.oid = fk.conrelid
  WHERE fk.confrelid = keys.oid AND fk.contype = 'f' AND fk.convalidated
    AND child.relnamespace = n.oid AND (child.relname, fk.conname) IN (
      ('projects', 'workspace_project_identity'), ('tasks', 'workspace_task_identity')
    )
)`;

// Legacy probes need only the organization ID column, never record content.
const pendingCopy = sql.join(
  [
    ...tables.map(
      (table) => sql`EXISTS (SELECT organization_id FROM public.${sql.identifier(table)})`,
    ),
    sql`EXISTS (SELECT FROM public.object_extension_values WHERE values <> '{}'::jsonb
    AND object_key IN ('task','project','company','contact'))`,
  ],
  sql` OR `,
);

type Readiness =
  | { status: "unsafe" | "unconfigured" }
  | { status: "missing" | "safe" | "absent"; role: string; oid: number };

// Check the physical columns created by 0107, including retired fields.
const incompatibleFields = sql`EXISTS (
  SELECT FROM public.object_extension_fields f
  JOIN public.workspace_schemas w ON w.organization_id = f.organization_id
  JOIN pg_catalog.pg_namespace n ON n.nspname = w.schema_name
  JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = CASE f.object_key
    WHEN 'task' THEN 'tasks' WHEN 'project' THEN 'projects' WHEN 'contact' THEN 'contacts'
    WHEN 'company' THEN 'companies' END
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    AND a.attname = 'f_' || replace(f.field_id::text, '-', '') AND NOT a.attisdropped
  WHERE f.definition->>'type' IS DISTINCT FROM 'record'
    AND f.definition->>'type' IS DISTINCT FROM 'lookup' AND (
    a.attnum IS NULL OR a.attnotnull OR a.atthasdef OR a.atttypmod <> -1 OR
    a.atttypid IS DISTINCT FROM CASE f.definition->>'type'
      WHEN 'text' THEN 'text'::regtype WHEN 'url' THEN 'text'::regtype
      WHEN 'select' THEN 'text'::regtype WHEN 'multi_select' THEN 'text[]'::regtype
      WHEN 'number' THEN 'double precision'::regtype WHEN 'checkbox' THEN 'boolean'::regtype
      WHEN 'date' THEN 'date'::regtype WHEN 'datetime' THEN 'timestamptz'::regtype END
  )
)`;

// Later migrations replace storage trigger bodies in place. Their ACLs stay owner-only.
// Pin the installed PL/pgSQL source, ignoring CRLF differences between checkouts.
const storageTriggersReady = sql`NOT EXISTS (
  SELECT FROM (VALUES
    ('public.guard_workspace_field()', '1d64620e8f90dfe466949fad01144fddc540940ebddc38dc8f034cabf87799d4'),
    ('public.add_workspace_fields()', '23bc37d63fff77c361d37db59264b5c5b60813fbdcbacf3f9ab2058e029a06b4'),
    ('public.workspace_table_storage(text,uuid)', 'a5a84007584aa4e0d3a4358737a67778b2169cb4f4502ae1475b485e755bf2f6'),
    ('public.provision_custom_table_storage()', 'fda3ff9198b305ca14592febfd9698d3fce5dd56f443289c8042a4aefb379caa'),
    ('public.drop_custom_table_storage()', '016825067320e3fa8c7aaf720252862c81a6cf426d13bcd63212593a5c6753bc'),
    ('public.guard_custom_table_catalog()', '94053f6e137504a8adb2ec828105a0b90d59ec00a1a803679ac47f0b09d366c7'),
    ('public.add_custom_table_fields()', 'dfe38ab4536d625f21bc3818404cee138c3f09c4019c1efcc965a6cf0a5d15d0'),
    ('public.drop_custom_table_field()', 'ae52cec9a1ab9c6636a35d379bde547ca9f3d987f98940af3e45d3ca0e9b4e52'),
    ('public.grant_workspace_runtime(text)', '0b855a412081a9e54cc5dec915f7397416a1e8c3269bc9eb8605fbe4cb28fa00')
  ) expected(signature, fingerprint)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(expected.signature)
  WHERE encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex')
    IS DISTINCT FROM expected.fingerprint
)`;

async function verifyRuntime(
  db: DatabaseExecutor,
  organizationId?: string,
  analyticsRole?: string | null,
): Promise<Readiness> {
  return db.transaction(
    async (tx) => {
      const runtime = await inspectRuntime(tx, "runtime", analyticsRole);
      if (runtime.status !== "configured")
        return { status: runtime.status === "unconfigured" ? "unconfigured" : "unsafe" };
      if (organizationId === undefined) {
        const [activation] = await tx.execute(sql`SELECT session_user <> current_user OR
          NOT (${storageTriggersReady}) OR pg_is_in_recovery() OR
          current_setting('default_transaction_read_only') = 'on' OR ${pendingCopy}
          OR ${incompatibleFields} AS blocked`);
        if (activation?.blocked !== false) return { status: "unsafe" };
      }
      const [row] = await tx.execute<{ status: "missing" | "unsafe" | "safe" }>(sql`
        SELECT status FROM (SELECT CASE
          WHEN w.schema_name IS NULL THEN 'missing'
          WHEN w.schema_name <> public.workspace_schema_name(o.id) OR NOT w.contacts_provisioned THEN 'unsafe'
          WHEN keys.oid IS NULL OR keys.relkind <> 'r' OR keys.relpersistence <> 'p'
            OR NOT (${customTableStorageReady})
            OR NOT (${identityValid}) OR ${contactTables.length} <> (
              SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_constraint k ON k.conrelid = c.oid
              WHERE c.relnamespace = n.oid AND c.relname = ANY(${sql.param([...contactTables])}::text[])
                AND k.conname = 'workspace_contact_organization' AND k.contype = 'c' AND k.convalidated
            ) THEN 'unsafe'
          ELSE ${workspaceAcl(runtime)} END AS status
        FROM public.organization o
        LEFT JOIN public.workspace_schemas w ON w.organization_id = o.id
        LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = w.schema_name
        LEFT JOIN pg_catalog.pg_class keys ON keys.relnamespace = n.oid AND keys.relname = 'entity_keys'
        ${organizationId === undefined ? sql`` : sql`WHERE o.id = ${organizationId}`}
        ) checked ORDER BY CASE status WHEN 'unsafe' THEN 0 WHEN 'missing' THEN 1 ELSE 2 END LIMIT 1
      `);
      if (row?.status === "unsafe") return { status: "unsafe" };
      return {
        ...runtime,
        status: row?.status ?? (organizationId === undefined ? "safe" : "absent"),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** "absent" is reserved for a deleted organization, never a lost binding. */
export function verifyWorkspaceRuntime(
  db: DatabaseExecutor,
  organizationId: string,
  analyticsRole?: string | null,
) {
  if (!organizationId) throw new Error("Workspace runtime verification requires an organization.");
  return verifyRuntime(db, organizationId, analyticsRole);
}

/** Check the connected runtime and every organization, including an empty installation. */
export async function assertWorkspaceRuntimeReady(
  db: Database,
  analyticsRole?: string | null,
): Promise<void> {
  const result = await verifyRuntime(db, undefined, analyticsRole).catch((error) => {
    throw new Error("Workspace runtime is not ready: verification failed.", { cause: error });
  });
  if (result.status !== "safe")
    throw new Error(`Workspace runtime is not ready: ${result.status}.`);
}
