import { migrateDatabase } from "../migrations";
import { withMigrationUpgrade } from "../testing/database/migration-upgrade";
import { rejection } from "../testing/rejection";
import { expect, test } from "bun:test";
import type postgres from "postgres";

const organizationId = "tables-upgrade";

test("a deployed runtime can remove table catalogs after the grant migration", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const role = sql(`tables_runtime_${crypto.randomUUID().replaceAll("-", "")}`);
    await sql`CREATE ROLE ${role} NOLOGIN`;
    try {
      await upgrade(
        { after: "0114_tables_entity_types", run: async () => {} },
        {
          after: "0125_resource_permissions",
          async run() {
            await sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
            await sql`GRANT SELECT, INSERT, UPDATE ON public.object_variant_catalogs TO ${role}`;
          },
        },
      );
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${role}`;
        await tx`DELETE FROM public.object_variant_catalogs WHERE object_key = 'table_row'`;
        const [access] = await tx`SELECT has_table_privilege(current_user,
          'public.object_variant_catalogs', 'TRUNCATE,REFERENCES,TRIGGER') AS elevated`;
        expect(access?.elevated).toBe(false);
      });
    } finally {
      await sql`DROP OWNED BY ${role}`;
      await sql`DROP ROLE ${role}`;
    }
  });
}, 60_000);

async function seed(sql: postgres.Sql) {
  const project = crypto.randomUUID();
  const task = crypto.randomUUID();
  const variant = crypto.randomUUID();
  await sql`INSERT INTO organization (id, name, slug)
    VALUES (${organizationId}, 'Existing workspace', ${organizationId})`;
  const [workspace] = await sql<{ schema_name: string }[]>`SELECT schema_name FROM workspace_schemas
    WHERE organization_id = ${organizationId}`;
  const namespace = workspace!.schema_name;
  for (const [id, type, container, title] of [
    [project, "project", project, "Existing project"],
    [task, "task", project, "Existing task"],
  ])
    await sql`INSERT INTO entities
      (organization_id, entity_id, entity_type, access_entity_id, title)
      VALUES (${organizationId}, ${id!}, ${type!}, ${container!}, ${title!})`;
  await sql`INSERT INTO ${sql(namespace)}.projects (organization_id, entity_id, description)
    VALUES (${organizationId}, ${project}, 'Preserve project description')`;
  await sql`INSERT INTO ${sql(namespace)}.tasks
    (organization_id, entity_id, project_entity_id, description, status, priority)
    VALUES (${organizationId}, ${task}, ${project}, 'Preserve task description', 'in_progress', 'high')`;
  await sql`INSERT INTO object_variant_catalogs
    (organization_id, object_key, scope_id, revision, write_revision, catalog)
    VALUES (${organizationId}, 'task', ${project}, 4, 7,
      ${sql.json({ variants: [{ id: variant, name: "Existing", fields: [] }], lifecycles: [] })})`;
  await sql`INSERT INTO object_variant_records
    (organization_id, object_key, scope_id, entity_id, variant_id, revision, version)
    VALUES (${organizationId}, 'task', ${project}, ${task}, ${variant}, 4, 9)`;
  return { namespace, project, task };
}

async function snapshot(sql: postgres.Sql, namespace: string) {
  const result: Record<string, postgres.JSONValue[]> = {};
  for (const [schema, table] of [
    ["public", "entities"],
    ["public", "workspace_schemas"],
    ["public", "object_variant_catalogs"],
    ["public", "object_variant_records"],
    [namespace, "entity_keys"],
    [namespace, "projects"],
    [namespace, "tasks"],
  ])
    result[`${schema}.${table}`] = (
      await sql`SELECT to_jsonb(t) - 'task_labels' - 'label_ids' AS row FROM ${sql(schema!)}.${sql(table!)} t
        WHERE organization_id = ${organizationId} ORDER BY to_jsonb(t)::text`
    ).map(({ row }) => row);
  return result;
}

test("0113 workspaces require a committed enum release and preserve tasks and catalogs through Tables", async () => {
  await withMigrationUpgrade(async (sql, upgrade, db) => {
    let existing: Awaited<ReturnType<typeof seed>> | undefined;
    let before: Awaited<ReturnType<typeof snapshot>> = {};
    await upgrade(
      {
        after: "0113_subscription_filters",
        run: async () => {
          existing = await seed(sql);
          before = await snapshot(sql, existing.namespace);
          const history = await sql`SELECT hash, created_at FROM drizzle.__drizzle_migrations
            ORDER BY id`;

          // The real entrypoint must not partly install Tables or rewrite existing task data.
          const error = await rejection(migrateDatabase(db));
          expect(error.cause).toMatchObject({
            code: "55P04",
            message: "Tables requires a committed 0114_tables_entity_types migration",
          });
          expect(await snapshot(sql, existing.namespace)).toEqual(before);
          expect([
            ...(await sql`SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id`),
          ]).toEqual([...history]);
          expect(
            await sql`SELECT enumlabel FROM pg_enum
              WHERE enumtypid = 'public.entity_type'::regtype AND enumlabel IN ('table','table_row')`,
          ).toHaveLength(0);
          expect(
            await sql`SELECT FROM pg_class
              WHERE relnamespace = 'public'::regnamespace AND relname = 'data_tables'`,
          ).toHaveLength(0);
        },
      },
      {
        after: "0114_tables_entity_types",
        run: async () => {
          expect(
            (
              await sql`SELECT enumlabel FROM pg_enum
                WHERE enumtypid = 'public.entity_type'::regtype AND enumlabel IN ('table','table_row')
                ORDER BY enumlabel`
            ).map(({ enumlabel }) => enumlabel),
          ).toEqual(["table", "table_row"]);
          // Release two uses the unchanged production entrypoint.
          await migrateDatabase(db);
        },
      },
    );
    expect(await snapshot(sql, existing!.namespace)).toEqual(before);
    const table = crypto.randomUUID();
    const row = crypto.randomUUID();
    for (const [id, type, container] of [
      [table, "table", table],
      [row, "table_row", table],
    ])
      await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
        VALUES (${organizationId}, ${id!}, ${type!}, ${container!})`;
    await sql`INSERT INTO data_tables (organization_id, entity_id)
      VALUES (${organizationId}, ${table})`;
    await sql`INSERT INTO table_rows (organization_id, entity_id, table_entity_id)
      VALUES (${organizationId}, ${row}, ${table})`;
    await sql`INSERT INTO object_variant_catalogs (organization_id, object_key, scope_id, catalog)
      VALUES (${organizationId}, 'table_row', ${table}, '{"variants":[],"lifecycles":[]}')`;
    expect([
      ...(await sql`SELECT scope_entity_type FROM object_variant_catalogs
        WHERE organization_id = ${organizationId} AND object_key = 'table_row'`),
    ]).toEqual([{ scope_entity_type: "table" }]);
    expect([
      ...(await sql`SELECT entity_id, table_entity_id FROM table_rows
        WHERE organization_id = ${organizationId}`),
    ]).toEqual([{ entity_id: row, table_entity_id: table }]);
  });
}, 60_000);
