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

async function inventory(db: DatabaseExecutor) {
  const organizations = await db.execute<{
    id: string;
    projects: string;
    tasks: string;
    payloads: string;
  }>(sql`
    SELECT o.id,
      (SELECT count(*) FROM public.projects WHERE organization_id = o.id) AS projects,
      (SELECT count(*) FROM public.tasks WHERE organization_id = o.id) AS tasks,
      (SELECT count(*) FROM public.object_extension_values
       WHERE organization_id = o.id AND object_key IN ('project', 'task') AND values <> '{}'::jsonb) AS payloads
    FROM public.organization o ORDER BY o.id
  `);
  const destinations = await db.execute<{ schema: string; projects: boolean; tasks: boolean }>(sql`
    SELECT nspname AS schema,
      to_regclass(format('%I.projects', nspname)) IS NOT NULL AS projects,
      to_regclass(format('%I.tasks', nspname)) IS NOT NULL AS tasks
    FROM pg_namespace WHERE nspname ~ '^ws_[0-9a-f]{60}$'
  `);
  const bySchema = new Map(destinations.map((row) => [row.schema, row]));
  return organizations.map(({ id, projects, tasks, payloads }) => {
    const schema = workspaceSchemaName({ organizationId: id });
    const destination = bySchema.get(schema);
    return {
      organizationId: id,
      schema,
      legacy: { projects: Number(projects), tasks: Number(tasks), payloads: Number(payloads) },
      destination: { projects: !!destination?.projects, tasks: !!destination?.tasks },
      ready: destination?.projects === destination?.tasks,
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
  for (const { organizationId, legacy, destination } of after) {
    const hasLegacyData = legacy.projects || legacy.tasks || legacy.payloads;
    if (hasLegacyData || !destination.projects || !destination.tasks)
      throw new MaintenanceError(
        `Incomplete cutover for organization ${JSON.stringify(organizationId)}. Keep writers stopped, inspect inventory and retry.`,
      );
  }
}

async function checkTarget(db: DatabaseExecutor, database: string) {
  const [current] = await db.execute(sql`SELECT current_database() AS name`);
  if (current?.name !== database)
    throw new MaintenanceError("Connected database differs from target.");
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
    for (const { organizationId, legacy, ready } of organizations) {
      try {
        if (!ready) throw new MaintenanceError("Only one destination table exists.");
        // Release DDL locks between organizations. The helper checks existing rows on every retry.
        await db.transaction(
          async (tx) => {
            await checkTarget(tx, database);
            await requireShutdown(tx);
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
