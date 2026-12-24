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

async function inventory(db: DatabaseExecutor, organizationId?: string) {
  const organizations = await db.execute<{
    id: string;
    schema: string;
    status: "absent" | "bound" | "incomplete" | "untrusted";
    has_projects: boolean;
    has_tasks: boolean;
    projects: string;
    tasks: string;
    payloads: string;
  }>(sql`
    SELECT o.id, o.expected AS schema,
      p.relkind IS NOT DISTINCT FROM 'r' AS has_projects,
      t.relkind IS NOT DISTINCT FROM 'r' AS has_tasks,
      CASE
        WHEN w.schema_name <> o.expected OR claimed.organization_id <> o.id THEN 'untrusted'
        WHEN w.schema_name IS NULL AND n.oid IS NULL THEN 'absent'
        WHEN w.schema_name IS NULL OR n.nspowner <> current_user::regrole THEN 'untrusted'
        WHEN p.relowner <> current_user::regrole OR t.relowner <> current_user::regrole
          OR p.relkind <> 'r' OR t.relkind <> 'r' THEN 'untrusted'
        WHEN p.oid IS NULL OR t.oid IS NULL THEN 'incomplete'
        ELSE 'bound'
      END AS status,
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
    LEFT JOIN pg_catalog.pg_class p ON p.relnamespace = n.oid AND p.relname = 'projects'
    LEFT JOIN pg_catalog.pg_class t ON t.relnamespace = n.oid AND t.relname = 'tasks'
    ORDER BY o.id
  `);
  return organizations.map(({ id, projects, tasks, payloads, ...row }) => {
    const schema = workspaceSchemaName({ organizationId: id });
    return {
      organizationId: id,
      schema,
      legacy: { projects: Number(projects), tasks: Number(tasks), payloads: Number(payloads) },
      destination: { projects: row.has_projects, tasks: row.has_tasks },
      status: schema === row.schema ? row.status : ("untrusted" as const),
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
  for (const { organizationId, legacy, status } of after) {
    const hasLegacyData = legacy.projects || legacy.tasks || legacy.payloads;
    if (hasLegacyData || status !== "bound")
      throw new MaintenanceError(
        `Incomplete cutover for organization ${JSON.stringify(organizationId)}. Keep writers stopped, inspect inventory and retry.`,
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
    for (const { organizationId, legacy } of organizations) {
      try {
        // Release DDL locks between organizations. The helper checks existing rows on every retry.
        await db.transaction(
          async (tx) => {
            await checkTarget(tx, database);
            await requireShutdown(tx);
            const [current] = await inventory(tx, organizationId);
            if (current?.status !== "absent" && current?.status !== "bound")
              throw new MaintenanceError(`Destination is ${current?.status ?? "missing"}.`);
            const copied = await copyWorkspaceTables(tx, organizationId);
            if (copied.projects !== legacy.projects || copied.tasks !== legacy.tasks)
              throw new MaintenanceError("Copied counts differ from the initial inventory.");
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
