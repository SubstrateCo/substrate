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
  const organizations = await db.execute<{ id: string; projects: string; tasks: string }>(sql`
    SELECT o.id,
      (SELECT count(*) FROM public.projects WHERE organization_id = o.id) AS projects,
      (SELECT count(*) FROM public.tasks WHERE organization_id = o.id) AS tasks
    FROM public.organization o ORDER BY o.id
  `);
  const destinations = await db.execute<{ schema: string; projects: boolean; tasks: boolean }>(sql`
    SELECT nspname AS schema,
      to_regclass(format('%I.projects', nspname)) IS NOT NULL AS projects,
      to_regclass(format('%I.tasks', nspname)) IS NOT NULL AS tasks
    FROM pg_namespace WHERE nspname ~ '^ws_[0-9a-f]{60}$'
  `);
  const bySchema = new Map(destinations.map((row) => [row.schema, row]));
  return organizations.map(({ id, projects, tasks }) => {
    const schema = workspaceSchemaName({ organizationId: id });
    const destination = bySchema.get(schema);
    return {
      organizationId: id,
      schema,
      legacy: { projects: Number(projects), tasks: Number(tasks) },
      destination: { projects: !!destination?.projects, tasks: !!destination?.tasks },
      ready: !destination?.projects && !destination?.tasks,
    };
  });
}

async function verifyCopy(db: DatabaseExecutor, organizationId: string, schema: string) {
  for (const name of ["projects", "tasks"]) {
    const table = sql.identifier(name);
    const mismatch = await db.execute(sql`
      SELECT 1 FROM (
        SELECT organization_id, entity_id FROM public.${table} WHERE organization_id = ${organizationId}
      ) source FULL JOIN ${sql.identifier(schema)}.${table} destination
        USING (organization_id, entity_id)
      WHERE source.entity_id IS NULL OR destination.entity_id IS NULL LIMIT 1
    `);
    if (mismatch.length) throw new MaintenanceError(`Copied ${name} identities differ. Aborting.`);
  }
}

export async function runMaintenance(connectionString: string, args: string[]) {
  const { target, database, apply } = maintenanceOptions(connectionString, args);
  const client = postgres(connectionString, { max: 1, prepare: false });
  const db = drizzle(client);
  try {
    // A failed copy rolls back all workspace DDL and rows. Never replay over an existing table:
    // even an empty destination could contain deletions made after the cutover.
    return await db.transaction(
      async (tx) => {
        const [current] = await tx.execute(sql`SELECT current_database() AS name`);
        if (current?.name !== database)
          throw new MaintenanceError("Connected database differs from target.");
        const organizations = await inventory(tx);
        if (apply) {
          if (organizations.some((org) => !org.ready))
            throw new MaintenanceError(
              "Existing workspace tables detected. Inspect inventory before proceeding.",
            );
          const { copyWorkspaceTables } = await import("../features/workspace-schema/copy");
          for (const { organizationId, schema } of organizations) {
            await copyWorkspaceTables(tx, organizationId);
            await verifyCopy(tx, organizationId, schema);
          }
        }
        return {
          target,
          applied: apply,
          organizations: apply ? await inventory(tx) : organizations,
        };
      },
      { isolationLevel: "repeatable read", accessMode: apply ? "read write" : "read only" },
    );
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
