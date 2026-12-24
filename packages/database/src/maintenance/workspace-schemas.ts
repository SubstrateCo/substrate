import type { DatabaseExecutor } from "../core/executor";
import { workspaceSchemaName } from "../core/objects/storage/names";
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

const contactTables = [
  "contacts",
  "contact_identifiers",
  "contact_addresses",
  "contact_urls",
  "companies",
  "contact_affiliations",
  "contact_interactions",
  "interaction_participants",
] as const;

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

async function inventory(db: DatabaseExecutor, organizationId?: string) {
  const organizations = await db.execute<{
    id: string;
    schema: string;
    binding: Status;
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
      EXISTS (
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
      ) AS identity_valid,
      ${contactCounts()} AS contact_counts,
      (SELECT count(*) FROM public.object_extension_values
       WHERE organization_id = o.id AND object_key IN ('contact', 'company', 'contact_interaction')
         AND values <> '{}'::jsonb) AS contact_payloads,
      (SELECT count(*) FROM public.projects WHERE organization_id = o.id) AS projects,
      (SELECT count(*) FROM public.tasks WHERE organization_id = o.id) AS tasks,
      (SELECT count(*) FROM public.object_extension_values
       WHERE organization_id = o.id AND object_key IN ('project', 'task') AND values <> '{}'::jsonb) AS payloads
    FROM (
      SELECT id, public.workspace_schema_name(id) AS expected FROM public.organization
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
    return {
      organizationId: id,
      schema,
      legacy: { projects: Number(projects), tasks: Number(tasks), payloads: Number(payloads) },
      destination: { projects: !!row.relations.projects, tasks: !!row.relations.tasks },
      status: groupStatus(["projects", "tasks"], true),
      identityStatus: identityStatus(),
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
  for (const {
    organizationId,
    legacy,
    status,
    identityStatus,
    contactLegacy,
    contactStatus,
  } of after) {
    const hasLegacyData = legacy.projects || legacy.tasks || legacy.payloads;
    if (hasLegacyData || status !== "bound" || identityStatus !== "bound")
      throw new MaintenanceError(
        `Incomplete cutover for organization ${JSON.stringify(organizationId)}. Keep writers stopped, inspect inventory and retry.`,
      );
    if (contactStatus !== "bound" || Object.values(contactLegacy).some((count) => count !== 0))
      throw new MaintenanceError(
        `Incomplete contact cutover for organization ${JSON.stringify(organizationId)}. Keep writers stopped, inspect inventory and retry.`,
      );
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

export async function runMaintenance(connectionString: string, args: string[]) {
  const { target, database, apply } = maintenanceOptions(connectionString, args);
  const client = postgres(connectionString, { max: 1, prepare: false });
  const db = drizzle(client);
  try {
    const inspect = () =>
      db.transaction(
        async (tx) => {
          await checkTarget(tx, database);
          if (apply) await requireShutdown(tx);
          const rows = await inventory(tx);
          if (apply) await requireShutdown(tx);
          return rows;
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    const organizations = await inspect();
    if (!apply) return { target, applied: false, organizations };

    const { copyWorkspaceTables } = await import("../features/workspace-schema/copy");
    for (const { organizationId, legacy, contactLegacy, contactStatus } of organizations) {
      try {
        // Release DDL locks between organizations. The helper checks existing rows on every retry.
        await db.transaction(
          async (tx) => {
            await checkTarget(tx, database);
            await requireShutdown(tx);
            const [current] = await inventory(tx, organizationId);
            if (current?.status !== "absent" && current?.status !== "bound")
              throw new MaintenanceError(`Destination is ${current?.status ?? "missing"}.`);
            if (current.contactStatus !== "absent" && current.contactStatus !== "bound")
              throw new MaintenanceError(`Contact destination is ${current.contactStatus}.`);
            if (current.contactStatus !== contactStatus)
              throw new MaintenanceError("Contact binding changed since the initial inventory.");
            if (current.identityStatus === "untrusted" || current.identityStatus === "incomplete")
              throw new MaintenanceError(`Workspace identity is ${current.identityStatus}.`);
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
            verifyFinalInventory([current], await inventory(tx, organizationId));
            await requireShutdown(tx);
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
    verifyFinalInventory(organizations, final);
    return { target, applied: true, organizations: final };
  } finally {
    await client.end();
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
