import type { Database, DatabaseExecutor, Transaction } from "../core/executor";
import { workspaceSchemaName } from "../core/objects/storage/names";
import {
  contactTables,
  identityValid,
  inspectRuntime,
  workspaceAcl,
  type Runtime,
  type RuntimeAcl,
} from "../features/workspace-schema/runtime-readiness";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

class MaintenanceError extends Error {}

export function maintenanceOptions(connectionString: string, args: string[]) {
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !database)
    throw new MaintenanceError("DATABASE_URL must specify a PostgreSQL host and database.");
  if (
    ["host", "hostaddr", "port", "database", "dbname", "path"].some((key) =>
      url.searchParams.has(key),
    )
  )
    throw new MaintenanceError("DATABASE_URL cannot override the target in query parameters.");
  const target = `${url.hostname}:${url.port || "5432"}/${database}`;
  const required = [
    "--apply",
    `--confirm-target=${target}`,
    "--writers-stopped",
    "--backup-verified",
  ];
  if (
    args.length &&
    (args.length !== required.length || !required.every((arg) => args.includes(arg)))
  )
    throw new MaintenanceError(
      "Run without arguments for inventory. Apply requires --apply --confirm-target=HOST:PORT/DATABASE --writers-stopped --backup-verified.",
    );
  return { target, database, apply: args.length > 0 };
}

async function runtimeConfiguration(db: DatabaseExecutor): Promise<Runtime> {
  // A damaged installation must not silently select the pre-0107 path.
  const [version] = await db.execute(sql`
    SELECT max(created_at) IN (1798141544232, 1798141792985)
      AND to_regprocedure('public.workspace_runtime_role()') IS NULL
      AND to_regprocedure('public.grant_workspace_runtime(text)') IS NULL
      AND to_regprocedure('public.add_workspace_fields()') IS NULL AS legacy,
      bool_or(created_at = 1798142150672) AS installed
    FROM drizzle.__drizzle_migrations
  `);
  if (version?.legacy === true) return { status: "pre-0107" };
  if (version?.installed !== true) return { status: "unsafe" };
  return inspectRuntime(db, "owner");
}

function requireRuntime(runtime: Runtime, expected: Runtime = runtime) {
  if (runtime.status === "pre-0107" && expected.status === "pre-0107") return;
  if (runtime.status !== "configured")
    throw new MaintenanceError(
      `Workspace runtime is ${runtime.status}. Review owner configuration.`,
    );
  if (
    expected.status !== "configured" ||
    expected.oid !== runtime.oid ||
    expected.role !== runtime.role
  )
    throw new MaintenanceError("Workspace runtime role changed. Keep writers stopped.");
}

type ContactTable = (typeof contactTables)[number];
type Status = "absent" | "bound" | "incomplete" | "untrusted";

function contactCounts() {
  const counts = contactTables.map(
    (table) => sql`
    ${table}::text, (SELECT count(*) FROM public.${sql.identifier(table)}
      WHERE organization_id = o.id)
  `,
  );
  return sql`jsonb_build_object(${sql.join(counts, sql`, `)})`;
}

async function inventory(db: DatabaseExecutor, runtime: Runtime, organizationId?: string) {
  const organizations = await db.execute<{
    id: string;
    schema: string;
    binding: Status;
    acl: RuntimeAcl;
    contacts_provisioned: boolean | null;
    relations: Partial<Record<ContactTable | "tasks" | "projects" | "entity_keys", boolean>>;
    identity_valid: boolean;
    contact_counts: Record<ContactTable, number>;
    contact_payloads: string;
    projects: string;
    tasks: string;
    payloads: string;
  }>(sql`
    SELECT o.id, o.expected AS schema, w.contacts_provisioned,
      ${workspaceAcl(runtime)} AS acl,
      CASE
        WHEN w.schema_name <> o.expected OR claimed.organization_id <> o.id THEN 'untrusted'
        WHEN w.schema_name IS NULL AND n.oid IS NULL THEN 'absent'
        WHEN w.schema_name IS NULL OR n.nspowner <> current_user::regrole THEN 'untrusted'
        WHEN n.oid IS NULL THEN 'incomplete'
        ELSE 'bound'
      END AS binding,
      (SELECT coalesce(jsonb_object_agg(c.relname,
         c.relkind = 'r' AND c.relpersistence = 'p' AND c.relowner = current_user::regrole
         AND (c.relname IN ('projects', 'tasks', 'entity_keys') OR EXISTS (
           SELECT FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid
             AND k.conname = 'workspace_contact_organization' AND k.contype = 'c' AND k.convalidated
         ))), '{}')
       FROM pg_catalog.pg_class c WHERE c.relnamespace = n.oid
         AND c.relname = ANY(${sql.param(["projects", "tasks", "entity_keys", ...contactTables])}::text[])) AS relations,
      ${identityValid} AS identity_valid,
      ${contactCounts()} AS contact_counts,
      (SELECT count(*) FROM public.object_extension_values
       WHERE organization_id = o.id AND object_key IN ('contact', 'company', 'contact_interaction')
         AND values <> '{}'::jsonb) AS contact_payloads,
      (SELECT count(*) FROM public.projects WHERE organization_id = o.id) AS projects,
      (SELECT count(*) FROM public.tasks WHERE organization_id = o.id) AS tasks,
      (SELECT count(*) FROM public.object_extension_values
       WHERE organization_id = o.id AND object_key IN ('project', 'task') AND values <> '{}'::jsonb) AS payloads
    FROM (
      SELECT id, ${
        runtime.status === "unsafe"
          ? sql`'ws_' || left(encode(sha256(convert_to(id, 'UTF8')), 'hex'), 60)`
          : sql`public.workspace_schema_name(id)`
      } AS expected FROM public.organization
      ${organizationId === undefined ? sql`` : sql`WHERE id = ${organizationId}`}
    ) o
    LEFT JOIN public.workspace_schemas w ON w.organization_id = o.id
    LEFT JOIN public.workspace_schemas claimed ON claimed.schema_name = o.expected
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = o.expected
    LEFT JOIN pg_catalog.pg_class keys ON keys.relnamespace = n.oid AND keys.relname = 'entity_keys'
    ORDER BY o.id
  `);
  return organizations.map(({ id, projects, tasks, payloads, ...row }) => {
    const schema = workspaceSchemaName({ organizationId: id });
    const binding = schema === row.schema ? row.binding : "untrusted";
    function groupStatus(
      tables: readonly (ContactTable | "projects" | "tasks")[],
      provisioned: boolean,
    ): Status {
      if (binding !== "bound") return binding;
      if (!provisioned)
        return tables.some((table) => row.relations[table] !== undefined) ? "untrusted" : "absent";
      if (tables.some((table) => row.relations[table] === false)) return "untrusted";
      return tables.every((table) => row.relations[table]) ? "bound" : "incomplete";
    }
    const contactStatus = groupStatus(contactTables, row.contacts_provisioned === true);
    function identityStatus(): Status | "upgrade-required" {
      if (binding !== "bound") return binding;
      if (row.relations.entity_keys === false) return "untrusted";
      if (row.relations.entity_keys) return row.identity_valid ? "bound" : "incomplete";
      return contactStatus === "absent" ? "upgrade-required" : "incomplete";
    }
    const status = groupStatus(["projects", "tasks"], true);
    const identity = identityStatus();
    const runtimeAcl =
      row.acl === "safe" &&
      (status !== "bound" || contactStatus !== "bound" || identity !== "bound")
        ? ("incomplete" as const)
        : row.acl;
    return {
      organizationId: id,
      runtimeAcl,
      schema,
      legacy: { projects: Number(projects), tasks: Number(tasks), payloads: Number(payloads) },
      destination: { projects: !!row.relations.projects, tasks: !!row.relations.tasks },
      status,
      identityStatus: identity,
      contactLegacy: { ...row.contact_counts, payloads: Number(row.contact_payloads) },
      contactDestination: contactTables.filter((table) => row.relations[table]),
      contactStatus,
    };
  });
}

export async function requireShutdown(db: DatabaseExecutor) {
  // PostgreSQL caches statistics in a transaction. Refresh before checking again at commit.
  await db.execute(sql`SELECT pg_catalog.pg_stat_clear_snapshot()`);
  const [state] = await db.execute(sql`
    SELECT current_setting('transaction_isolation') AS isolation, NOT EXISTS (
      SELECT FROM pg_catalog.pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()
        AND backend_type IS DISTINCT FROM 'autovacuum worker'
    ) AND NOT EXISTS (
      SELECT FROM pg_catalog.pg_prepared_xacts WHERE database = current_database()
    ) AS isolated
  `);
  if (state?.isolation !== "repeatable read" && state?.isolation !== "serializable")
    throw new MaintenanceError("Maintenance requires repeatable read or serializable isolation.");
  if (state.isolated !== true)
    throw new MaintenanceError(
      "Other database sessions or prepared transactions detected. Shut down applications and workers, drain connections, resolve pending transactions and retry.",
    );
}

type Inventory = Awaited<ReturnType<typeof inventory>>;

export function verifyFinalInventory(before: Inventory, after: Inventory) {
  if (
    before.length !== after.length ||
    after.some((org, i) => org.organizationId !== before[i]?.organizationId)
  )
    throw new MaintenanceError(
      "Organizations changed. Keep writers stopped, inspect inventory and retry.",
    );
  for (const [
    index,
    { organizationId, legacy, status, identityStatus, contactLegacy, contactStatus, runtimeAcl },
  ] of after.entries()) {
    const hasLegacyData = legacy.projects || legacy.tasks || legacy.payloads;
    if (hasLegacyData || status !== "bound" || identityStatus !== "bound")
      throw new MaintenanceError(
        `Incomplete cutover for organization ${JSON.stringify(organizationId)}. Keep writers stopped, inspect inventory and retry.`,
      );
    if (contactStatus !== "bound" || Object.values(contactLegacy).some((count) => count !== 0))
      throw new MaintenanceError(
        `Incomplete contact cutover for organization ${JSON.stringify(organizationId)}. Keep writers stopped, inspect inventory and retry.`,
      );
    const expected = before[index]?.runtimeAcl === "pre-0107" ? "pre-0107" : "safe";
    if (runtimeAcl !== expected)
      throw new MaintenanceError(`Workspace runtime ACL is ${runtimeAcl}. Keep writers stopped.`);
  }
}

async function checkTarget(db: DatabaseExecutor, database: string) {
  await db.execute(sql`SET LOCAL search_path = pg_catalog, public, pg_temp`);
  const [current] = await db.execute(sql`
    SELECT current_database() AS name, NOT EXISTS (
      SELECT FROM pg_catalog.pg_namespace n,
        LATERAL pg_catalog.aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) acl
      WHERE n.nspname = 'public' AND acl.privilege_type = 'CREATE'
        AND acl.grantee NOT IN (n.nspowner, current_user::regrole)
    ) AS trusted
  `);
  if (current?.name !== database)
    throw new MaintenanceError("Connected database differs from target.");
  if (current.trusted !== true)
    throw new MaintenanceError(
      "Unsafe CREATE grants on the public schema. Review privileges before retrying.",
    );
}

export interface MaintenanceConnection {
  db: Database;
  /** Throw on identity or admission failure, both before work and before commit. */
  verify(tx: Transaction): Promise<void>;
}

export async function runMaintenance(
  connectionString: string,
  args: string[],
  connection?: MaintenanceConnection,
) {
  const { target, database, apply } = maintenanceOptions(connectionString, args);
  let client: ReturnType<typeof postgres> | undefined;
  let db: Database;
  if (connection) {
    db = connection.db;
  } else {
    client = postgres(connectionString, { max: 1, prepare: false });
    db = drizzle(client);
  }
  async function verify(tx: Transaction) {
    await connection?.verify(tx);
    if (apply) await requireShutdown(tx);
  }
  try {
    const inspect = () =>
      db.transaction(
        async (tx) => {
          await checkTarget(tx, database);
          await verify(tx);
          const runtime = await runtimeConfiguration(tx);
          const organizations = await inventory(tx, runtime);
          await verify(tx);
          return { runtime, organizations };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    const { runtime, organizations } = await inspect();
    if (!apply) return { target, applied: false, runtime, organizations };
    requireRuntime(runtime);
    // Rotation may leave access on only one workspace. Do not start granting
    // the replacement role elsewhere while any unexpected ACL is still present.
    const unsafe = organizations.find((org) => org.runtimeAcl === "unsafe");
    if (unsafe)
      throw new MaintenanceError(
        `Workspace runtime ACL is unsafe for organization ${JSON.stringify(unsafe.organizationId)}. ` +
          `Destination is ${unsafe.status}. Contact destination is ${unsafe.contactStatus}. Workspace identity is ${unsafe.identityStatus}.`,
      );

    const { copyWorkspaceTables } = await import("../features/workspace-schema/copy");
    for (const { organizationId, legacy, contactLegacy, contactStatus } of organizations) {
      try {
        // Release DDL locks between organizations. The helper checks existing rows on every retry.
        await db.transaction(
          async (tx) => {
            await checkTarget(tx, database);
            await verify(tx);
            requireRuntime(await runtimeConfiguration(tx), runtime);
            const [current] = await inventory(tx, runtime, organizationId);
            if (current?.status !== "absent" && current?.status !== "bound")
              throw new MaintenanceError(`Destination is ${current?.status ?? "missing"}.`);
            if (current.contactStatus !== "absent" && current.contactStatus !== "bound")
              throw new MaintenanceError(`Contact destination is ${current.contactStatus}.`);
            if (current.contactStatus !== contactStatus)
              throw new MaintenanceError("Contact binding changed since the initial inventory.");
            if (current.identityStatus === "untrusted" || current.identityStatus === "incomplete")
              throw new MaintenanceError(`Workspace identity is ${current.identityStatus}.`);
            if (current.runtimeAcl === "unsafe")
              throw new MaintenanceError("Workspace runtime ACL is unsafe.");
            if (
              current.contactLegacy.payloads !== contactLegacy.payloads ||
              contactTables.some((table) => current.contactLegacy[table] !== contactLegacy[table])
            )
              throw new MaintenanceError("Contact counts changed since the initial inventory.");
            const copied = await copyWorkspaceTables(tx, organizationId);
            if (copied.projects !== legacy.projects || copied.tasks !== legacy.tasks)
              throw new MaintenanceError("Copied counts differ from the initial inventory.");
            // The helper must see whether the contact group existed before provisioning.
            const { copyWorkspaceContacts } =
              await import("../features/workspace-schema/contact-copy");
            const contacts = await copyWorkspaceContacts(tx, organizationId);
            if (contactTables.some((table) => contacts[table] !== contactLegacy[table]))
              throw new MaintenanceError(
                "Copied contact counts differ from the initial inventory.",
              );
            if (runtime.status === "configured" && current.runtimeAcl === "missing") {
              requireRuntime(await runtimeConfiguration(tx), runtime);
              await tx.execute(sql`SELECT public.grant_workspace_runtime(${organizationId})`);
            }
            requireRuntime(await runtimeConfiguration(tx), runtime);
            verifyFinalInventory([current], await inventory(tx, runtime, organizationId));
            await verify(tx);
          },
          { isolationLevel: "repeatable read" },
        );
      } catch (error) {
        const reason =
          error instanceof MaintenanceError ? error.message : "Copy or verification failed.";
        throw new MaintenanceError(
          `Stopped at organization ${JSON.stringify(organizationId)}. ${reason} ` +
            "Earlier organizations remain committed. Keep writers stopped, inspect the destination, resolve the failure and retry the same command.",
        );
      }
    }
    const final = await inspect();
    requireRuntime(final.runtime, runtime);
    verifyFinalInventory(organizations, final.organizations);
    return { target, applied: true, ...final };
  } finally {
    await client?.end();
  }
}

if (import.meta.main) {
  try {
    if (!process.env.DATABASE_URL) throw new MaintenanceError("DATABASE_URL is required.");
    console.log(
      JSON.stringify(await runMaintenance(process.env.DATABASE_URL, Bun.argv.slice(2)), null, 2),
    );
  } catch (error) {
    // Connection and query errors may contain credentials or row values.
    console.error(
      error instanceof MaintenanceError
        ? error.message
        : "Maintenance failed. Check configuration and rerun inventory.",
    );
    process.exitCode = 1;
  }
}
