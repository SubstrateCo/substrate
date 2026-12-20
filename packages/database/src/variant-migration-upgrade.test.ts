import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { expect, test } from "bun:test";
import type postgres from "postgres";

const zero = "00000000-0000-0000-0000-000000000000";

async function snapshot(sql: postgres.Sql) {
  const tables = await sql`SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' ORDER BY tablename`;
  const rows: Record<string, postgres.JSONValue[]> = {};
  for (const { tablename } of tables)
    rows[tablename] = (
      await sql`SELECT to_jsonb(t) AS row FROM ${sql(tablename)} t ORDER BY to_jsonb(t)::text`
    ).map(({ row }) => row);
  return rows;
}

async function variantSchema(sql: postgres.Sql) {
  expect(
    (
      await sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'
      AND tablename LIKE 'object_variant_%' ORDER BY tablename`
    ).map(({ tablename }) => tablename),
  ).toEqual(["object_variant_catalogs", "object_variant_records"]);
  expect(await sql`SELECT * FROM object_variant_catalogs`).toHaveLength(0);
  expect(await sql`SELECT * FROM object_variant_records`).toHaveLength(0);
  const constraints = await sql`SELECT conname FROM pg_constraint WHERE conname IN (
    'obj_variant_catalogs_org_fk', 'obj_variant_catalogs_scope_fk',
    'obj_variant_records_catalog_fk', 'obj_variant_records_entity_fk',
    'obj_variant_records_scope_fk')`;
  expect(constraints).toHaveLength(5);
}

test("fresh databases install scoped variant catalogs and records", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    await upgrade();
    await variantSchema(sql);
  });
}, 60_000);

test("0090 preserves populated 0089 records, headers, and extension data", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    let before: Awaited<ReturnType<typeof snapshot>> = {};
    await upgrade({
      after: "0089_shared_objects",
      run: async () => {
        const contact = crypto.randomUUID();
        await sql`INSERT INTO organization (id, name, slug) VALUES ('variant-upgrade', 'Keep', 'keep')`;
        await sql`INSERT INTO entities
          (organization_id, entity_id, entity_type, access_entity_id, title, archived_at,
            created_at, updated_at)
          VALUES ('variant-upgrade', ${contact}, 'contact', ${contact}, 'Keep header',
            '2026-12-01T09:00:00Z', '2026-11-01T09:00:00Z', '2026-12-01T09:00:00Z')`;
        await sql`INSERT INTO contacts (organization_id, entity_id, notes)
          VALUES ('variant-upgrade', ${contact}, 'Keep notes')`;
        await sql`INSERT INTO object_extension_schemas
          (organization_id, object_key, revision, write_revision)
          VALUES ('variant-upgrade', 'contact', 8, 13)`;
        await sql`INSERT INTO object_extension_values
          (organization_id, object_key, entity_id, values, version)
          VALUES ('variant-upgrade', 'contact', ${contact}, '{"saved":"value"}', 21)`;
        const project = crypto.randomUUID();
        const task = crypto.randomUUID();
        const table = crypto.randomUUID();
        const row = crypto.randomUUID();
        const deal = crypto.randomUUID();
        const stage = crypto.randomUUID();
        for (const [id, type, container] of [
          [project, "project", project],
          [task, "task", project],
          [table, "table", table],
          [row, "table_row", table],
          [deal, "deal", deal],
        ] as const)
          await sql`INSERT INTO entities
            (organization_id, entity_id, entity_type, access_entity_id, title)
            VALUES ('variant-upgrade', ${id}, ${type}, ${container}, 'Existing record')`;
        await sql`INSERT INTO projects (organization_id, entity_id)
          VALUES ('variant-upgrade', ${project})`;
        await sql`INSERT INTO tasks (organization_id, entity_id, project_entity_id, status)
          VALUES ('variant-upgrade', ${task}, ${project}, 'in_progress')`;
        await sql`INSERT INTO data_tables (organization_id, entity_id, row_count)
          VALUES ('variant-upgrade', ${table}, 1)`;
        await sql`INSERT INTO table_rows
          (organization_id, entity_id, table_entity_id, values, version)
          VALUES ('variant-upgrade', ${row}, ${table}, '{"saved":"row"}', 17)`;
        await sql`INSERT INTO crm_stages (organization_id, id, name, position)
          VALUES ('variant-upgrade', ${stage}, 'Existing stage', 0)`;
        await sql`INSERT INTO crm_deals
          (organization_id, entity_id, entity_type, stage_id, amount, currency, version)
          VALUES ('variant-upgrade', ${deal}, 'deal', ${stage}, 125.50, 'USD', 9)`;
        before = await snapshot(sql);
      },
    });
    const after = await snapshot(sql);
    for (const [table, rows] of Object.entries(before)) expect(after[table]).toEqual(rows);
    await variantSchema(sql);
  });
}, 60_000);

test("variant keys enforce organization, type, container, and cascading deletion", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    await upgrade();
    for (const org of ["variant-a", "variant-b"])
      await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
    const entity = async (org: string, type: string, parent?: string) => {
      const id = crypto.randomUUID();
      await sql`INSERT INTO entities
        (organization_id, entity_id, entity_type, access_entity_id, title)
        VALUES (${org}, ${id}, ${type}, ${parent ?? id}, 'Original header')`;
      return id;
    };
    const project = await entity("variant-a", "project");
    const otherProject = await entity("variant-a", "project");
    const table = await entity("variant-a", "table");
    const task = await entity("variant-a", "task", project);
    const row = await entity("variant-a", "table_row", table);
    const deal = await entity("variant-a", "deal");
    const foreignTask = await entity("variant-b", "task");
    const catalog = async (org: string, key: string, scope: string) =>
      sql`INSERT INTO object_variant_catalogs (organization_id, object_key, scope_id, catalog)
        VALUES (${org}, ${key}, ${scope}, '{"variants":[]}')`;
    const record = async (org: string, key: string, scope: string, id: string) =>
      sql`INSERT INTO object_variant_records
        (organization_id, object_key, scope_id, entity_id, variant_id, revision)
        VALUES (${org}, ${key}, ${scope}, ${id}, ${crypto.randomUUID()}, 1)`;
    await catalog("variant-a", "task", project);
    await catalog("variant-a", "task", otherProject);
    await catalog("variant-a", "table_row", table);
    await catalog("variant-a", "deal", zero);
    expect(catalog("variant-a", "deal", project)).rejects.toMatchObject({ code: "23514" });
    expect(catalog("variant-a", "task", table)).rejects.toMatchObject({ code: "23503" });
    expect(catalog("variant-b", "task", project)).rejects.toMatchObject({ code: "23503" });
    expect(record("variant-a", "task", project, foreignTask)).rejects.toMatchObject({
      code: "23503",
    });
    expect(record("variant-a", "task", otherProject, task)).rejects.toMatchObject({
      code: "23503",
    });
    expect(record("variant-a", "task", project, row)).rejects.toMatchObject({
      code: "23503",
    });
    expect(record("variant-a", "task", crypto.randomUUID(), task)).rejects.toMatchObject({
      code: "23503",
    });
    await record("variant-a", "task", project, task);
    await record("variant-a", "table_row", table, row);
    await record("variant-a", "deal", zero, deal);
    expect([
      ...(await sql`SELECT entity_id FROM object_variant_records
      WHERE organization_id = 'variant-a' AND object_key = 'task' AND scope_id = ${project}`),
    ]).toEqual([{ entity_id: task }]);
    expect([...(await sql`SELECT title FROM entities WHERE entity_id = ${task}`)]).toEqual([
      { title: "Original header" },
    ]);
    await sql`DELETE FROM entities WHERE entity_id = ${task}`;
    expect(await sql`SELECT * FROM object_variant_records WHERE entity_id = ${task}`).toHaveLength(
      0,
    );
    await sql`DELETE FROM object_variant_catalogs WHERE object_key = 'table_row'`;
    expect(await sql`SELECT * FROM object_variant_records WHERE entity_id = ${row}`).toHaveLength(
      0,
    );
    await sql`DELETE FROM entities WHERE entity_id = ${project}`;
    expect(
      await sql`SELECT * FROM object_variant_catalogs WHERE scope_id = ${project}`,
    ).toHaveLength(0);
    await sql`DELETE FROM organization WHERE id = 'variant-a'`;
    expect(await sql`SELECT * FROM object_variant_catalogs`).toHaveLength(0);
    expect(await sql`SELECT * FROM object_variant_records`).toHaveLength(0);
    expect([
      ...(await sql`SELECT entity_id FROM entities WHERE organization_id = 'variant-b'`),
    ]).toEqual([{ entity_id: foreignTask }]);
  });
}, 60_000);
