import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { freshDatabase, setupDatabase } from "../../testing/database/database";
import { createPurgeRuntime } from "../../testing/purge-runtime";
import { rejection } from "../../testing/rejection";
import { purgeOrganization } from "../organization-purge/purge";
import { provisionWorkspaceTables } from "./provision";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const name = (organizationId: string) => workspaceSchemaName({ organizationId });
const a = sql.identifier(name(f.orgA));
const b = sql.identifier(name(f.orgB));

async function namespace(organizationId: string) {
  const [row] = await f.db.execute<{ oid: number }>(
    sql`SELECT oid FROM pg_namespace WHERE nspname = ${name(organizationId)}`,
  );
  return row?.oid;
}

test("raw organization inserts provision the workspace atomically, even for opaque IDs", async () => {
  const org = "会社'\"; --".repeat(12);
  const error = await rejection(
    f.db.transaction(async (tx) => {
      await tx.execute(
        sql`INSERT INTO organization (id, name, slug) VALUES (${org}, 'Org', 'new')`,
      );
      await provisionWorkspaceTables(tx, org);
      const tables = await tx.execute(sql`SELECT tablename FROM pg_tables
      WHERE schemaname = ${name(org)} ORDER BY tablename`);
      expect(tables.map((row) => row.tablename)).toEqual([
        "companies",
        "contact_addresses",
        "contact_affiliations",
        "contact_identifiers",
        "contact_interactions",
        "contact_urls",
        "contacts",
        "entity_keys",
        "interaction_participants",
        "projects",
        "tasks",
      ]);
      throw new Error("roll back workspace");
    }),
  );
  expect(error.message).toBe("roll back workspace");
  expect(await namespace(org)).toBeUndefined();
  expect(
    await f.db.execute(sql`SELECT FROM workspace_schemas WHERE organization_id = ${org}`),
  ).toHaveLength(0);
});

test("an existing namespace blocks creation and rolls back the organization", async () => {
  const org = "occupied";
  await f.db.transaction(async (tx) => {
    await tx.execute(sql`CREATE SCHEMA ${sql.identifier(name(org))}`);
    const error = await rejection(
      tx.transaction(async (savepoint) => {
        await savepoint.execute(
          sql`INSERT INTO organization (id, name, slug) VALUES (${org}, 'Org', 'new')`,
        );
      }),
    );
    expect(error).toMatchObject({ cause: { code: "42P06" } });
    expect(await tx.execute(sql`SELECT FROM organization WHERE id = ${org}`)).toHaveLength(0);
    await tx.execute(sql`DROP SCHEMA ${sql.identifier(name(org))}`);
  });
});

for (const [kind, create, verify, remove] of [
  [
    "external view",
    sql`CREATE VIEW public.workspace_dependency AS SELECT entity_id FROM ${a}.tasks`,
    sql`SELECT FROM public.workspace_dependency`,
    sql`DROP VIEW public.workspace_dependency`,
  ],
  [
    "external foreign key",
    sql`CREATE TABLE ${b}.workspace_dependency (project uuid REFERENCES ${a}.projects (entity_id))`,
    sql`SELECT FROM pg_constraint WHERE conrelid = ${`${name(f.orgB)}.workspace_dependency`}::regclass
      AND confrelid = ${`${name(f.orgA)}.projects`}::regclass AND contype = 'f'`,
    sql`DROP TABLE ${b}.workspace_dependency`,
  ],
  [
    "unexpected workspace table",
    sql`CREATE TABLE ${a}.workspace_dependency (id integer)`,
    sql`SELECT FROM ${a}.workspace_dependency`,
    sql`DROP TABLE ${a}.workspace_dependency`,
  ],
] as const) {
  test(`cleanup preserves the binding and all tables on an ${kind}`, async () => {
    await f.db.transaction(async (tx) => {
      await tx.execute(create);
      const removeBinding = sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${f.orgA}`;
      const error = await rejection(
        tx.transaction((savepoint) => savepoint.execute(removeBinding)),
      );
      expect(error).toMatchObject({ cause: { code: "2BP01" } });
      expect(await tx.execute(verify)).toHaveLength(kind === "external foreign key" ? 1 : 0);
      expect(
        await tx.execute(sql`SELECT FROM public.workspace_schemas
        WHERE organization_id = ${f.orgA} AND schema_name = ${name(f.orgA)}`),
      ).toHaveLength(1);
      await tx.execute(sql`SELECT FROM ${a}.tasks, ${a}.projects, ${a}.contacts LIMIT 0`);
      await tx.execute(remove);
      await tx.execute(removeBinding);
    });
    expect(await namespace(f.orgA)).toBeUndefined();
  });
}

test("trusted provisioning binds an existing organization and rolls back with its caller", async () => {
  await f.db.execute(sql`DELETE FROM workspace_schemas WHERE organization_id = ${f.orgA}`);
  const error = await rejection(
    f.db.transaction(async (tx) => {
      await provisionWorkspaceTables(tx, f.orgA);
      const indexes = await tx.execute(sql`SELECT tablename FROM pg_indexes
        WHERE schemaname = ${name(f.orgA)} AND indexdef LIKE '% USING gin %' ORDER BY tablename`);
      expect([...indexes]).toEqual([{ tablename: "projects" }, { tablename: "tasks" }]);
      throw new Error("cancel provisioning");
    }),
  );
  expect(error.message).toBe("cancel provisioning");
  expect(await namespace(f.orgA)).toBeUndefined();
  await provisionWorkspaceTables(f.db, f.orgA);
  expect(await namespace(f.orgA)).toBeDefined();
});

test("local tables enforce organization, identity, access container and project structure", async () => {
  const project = crypto.randomUUID();
  const other = crypto.randomUUID();
  const task = crypto.randomUUID();
  const child = crypto.randomUUID();
  await f.db
    .execute(sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
    VALUES (${f.orgA}, ${project}, 'project', ${project}), (${f.orgA}, ${other}, 'project', ${other}),
      (${f.orgA}, ${task}, 'task', ${project}), (${f.orgA}, ${child}, 'task', ${project})`);
  const addTask = (id: string, container: string, parent: string | null = null) =>
    f.db
      .execute(sql`INSERT INTO ${a}.tasks (organization_id, entity_id, project_entity_id, parent_task_entity_id)
      VALUES (${f.orgA}, ${id}, ${container}, ${parent}) RETURNING entity_type, extension_version, status`);
  const fk = { cause: { code: "23503" } };
  expect(await rejection(addTask(task, project))).toMatchObject(fk);
  expect(
    await rejection(
      f.db.execute(sql`INSERT INTO ${b}.projects (organization_id, entity_id)
    VALUES (${f.orgA}, ${project})`),
    ),
  ).toMatchObject({ cause: { code: "23514" } });
  expect(
    await rejection(
      f.db.execute(sql`INSERT INTO ${a}.projects (organization_id, entity_id)
    VALUES (${f.orgA}, ${task})`),
    ),
  ).toMatchObject(fk);
  const projects = await f.db.execute(sql`INSERT INTO ${a}.projects (organization_id, entity_id)
    VALUES (${f.orgA}, ${project}), (${f.orgA}, ${other}) RETURNING entity_type, extension_version`);
  expect(projects[0]).toEqual({ entity_type: "project", extension_version: 0 });
  expect(await rejection(addTask(task, other))).toMatchObject(fk);
  expect(await rejection(addTask(child, project, task))).toMatchObject(fk);
  expect((await addTask(task, project))[0]).toEqual({
    entity_type: "task",
    extension_version: 0,
    status: "not_started",
  });
  await addTask(child, project, task);
  await provisionWorkspaceTables(f.db, f.orgA);
  expect(await f.db.execute(sql`SELECT FROM ${a}.tasks`)).toHaveLength(2);
  const kept = await namespace(f.orgB);
  const runtime = await createPurgeRuntime();
  try {
    await purgeOrganization(runtime.db, f.orgA, { batchSize: 1 });
  } finally {
    await runtime.close();
  }
  expect(await namespace(f.orgA)).toBeUndefined();
  expect(await namespace(f.orgB)).toBe(kept);
});

test("fixture reset removes dynamic columns and extra bindings while keeping baseline schemas", async () => {
  const field = fieldColumnName(crypto.randomUUID());
  const kept = await namespace(f.orgB);
  await f.db.execute(sql`ALTER TABLE ${a}.tasks ADD COLUMN ${sql.identifier(field)} text`);
  await f.db.execute(
    sql`INSERT INTO organization (id, name, slug) VALUES ('extra', 'Extra', 'extra')`,
  );
  await freshDatabase();
  expect(await namespace("extra")).toBeUndefined();
  expect(await namespace(f.orgB)).toBe(kept);
  expect(await namespace(f.orgA)).toBeDefined();
  expect(
    await f.db
      .execute(sql`SELECT FROM pg_attribute WHERE attrelid = ${`${name(f.orgA)}.tasks`}::regclass
    AND attname = ${field}`),
  ).toHaveLength(0);
});
