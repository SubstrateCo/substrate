import type { Database, DatabaseExecutor } from "../../core/executor";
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
  "contact_interactions",
  "interaction_participants",
] as const;
const tables = ["projects", "tasks", ...contactTables];

export async function inspectRuntime(
  db: DatabaseExecutor,
  caller: "owner" | "runtime",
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
        AND NOT EXISTS (
          SELECT FROM (VALUES
            ('workspace_schemas', false, false), ('actors', false, false), ('member', false, false),
            ('user_agents', false, false), ('organization_apps', false, false),
            ('organization', true, true), ('entities', true, true),
            ('object_extension_schemas', true, false), ('object_extension_fields', true, false),
            ('object_extension_values', true, false), ('object_extension_references', true, true)
          ) required(tbl, add_rows, remove_rows)
          LEFT JOIN pg_catalog.pg_class c ON c.oid = to_regclass('public.' || required.tbl)
          WHERE c.relowner IS DISTINCT FROM w.relowner OR c.relrowsecurity
            OR NOT has_table_privilege(r.oid, c.oid, 'SELECT')
            OR (add_rows AND NOT has_table_privilege(r.oid, c.oid, 'INSERT'))
            OR (remove_rows AND NOT has_table_privilege(r.oid, c.oid, 'DELETE'))
            OR EXISTS (
              SELECT FROM aclexplode(c.relacl) a WHERE a.grantee <> w.relowner AND
                (a.grantee <> r.oid OR a.is_grantable OR a.privilege_type NOT IN ('SELECT','INSERT','UPDATE','DELETE')
                  OR (required.tbl IN ('object_extension_schemas','object_extension_fields')
                    AND a.privilege_type IN ('UPDATE','DELETE')))
            )
            OR EXISTS (
              SELECT FROM pg_catalog.pg_attribute col, LATERAL aclexplode(col.attacl) a
              WHERE col.attrelid = c.oid AND a.grantee <> w.relowner AND
                (a.grantee <> r.oid OR a.is_grantable OR a.privilege_type = 'REFERENCES'
                  OR (required.tbl = 'object_extension_schemas' AND col.attname NOT IN ('revision','write_revision','retired_field_ids'))
                  OR (required.tbl = 'object_extension_fields' AND col.attname <> 'definition'))
            )
        )
        AND has_column_privilege(r.oid, 'public.object_extension_schemas', 'revision', 'UPDATE')
        AND has_column_privilege(r.oid, 'public.object_extension_schemas', 'write_revision', 'UPDATE')
        AND has_column_privilege(r.oid, 'public.object_extension_schemas', 'retired_field_ids', 'UPDATE')
        AND has_column_privilege(r.oid, 'public.object_extension_fields', 'definition', 'UPDATE')
        AND NOT EXISTS (
          SELECT FROM aclexplode(w.relacl) a WHERE a.grantee <> w.relowner
            AND (a.grantee <> r.oid OR a.is_grantable OR a.privilege_type <> 'SELECT')
        )
        AND NOT EXISTS (
          SELECT FROM pg_catalog.pg_attribute col, LATERAL aclexplode(col.attacl) a
          WHERE col.attrelid = w.oid AND a.grantee <> w.relowner
        )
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
  const expected = sql`${sql.param([...tables])}::text[]`;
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
    ) <> ${tables.length} THEN 'missing'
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
    AND object_key IN ('task','project','company','contact','contact_interaction'))`,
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
    WHEN 'company' THEN 'companies' WHEN 'contact_interaction' THEN 'contact_interactions' END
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

async function verifyRuntime(db: DatabaseExecutor, organizationId?: string): Promise<Readiness> {
  return db.transaction(
    async (tx) => {
      const runtime = await inspectRuntime(tx, "runtime");
      if (runtime.status !== "configured")
        return { status: runtime.status === "unconfigured" ? "unconfigured" : "unsafe" };
      if (organizationId === undefined) {
        const [activation] = await tx.execute(sql`SELECT pg_is_in_recovery() OR
          current_setting('default_transaction_read_only') = 'on' OR ${pendingCopy}
          OR ${incompatibleFields} AS blocked`);
        if (activation?.blocked !== false) return { status: "unsafe" };
      }
      const [row] = await tx.execute<{ status: "missing" | "unsafe" | "safe" }>(sql`
        SELECT status FROM (SELECT CASE
          WHEN w.schema_name IS NULL THEN 'missing'
          WHEN w.schema_name <> public.workspace_schema_name(o.id) OR NOT w.contacts_provisioned THEN 'unsafe'
          WHEN keys.oid IS NULL OR keys.relkind <> 'r' OR keys.relpersistence <> 'p'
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
export function verifyWorkspaceRuntime(db: DatabaseExecutor, organizationId: string) {
  if (!organizationId) throw new Error("Workspace runtime verification requires an organization.");
  return verifyRuntime(db, organizationId);
}

/** Check the connected runtime and every organization, including an empty installation. */
export async function assertWorkspaceRuntimeReady(db: Database): Promise<void> {
  const result = await verifyRuntime(db).catch(() => {
    throw new Error("Workspace runtime is not ready: verification failed.");
  });
  if (result.status !== "safe")
    throw new Error(`Workspace runtime is not ready: ${result.status}.`);
}
