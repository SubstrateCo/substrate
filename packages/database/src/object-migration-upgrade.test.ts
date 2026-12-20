import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { createDatabase } from "./client";
import { commit } from "./core/effects";
import { RepositoryContext } from "./core/repository-context";
import { projectRepository } from "./features/projects/repository";
import { tablesRepository } from "./features/tables/repository";
import { taskRepository } from "./features/tasks/repository";
import { testDatabaseURL } from "./testing/database/environment";
import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { expect, test } from "bun:test";
import type postgres from "postgres";

const zero = "00000000-0000-0000-0000-000000000000";

type Reference = {
  organization_id: string;
  table_entity_id: string;
  row_entity_id: string;
  column_id: string;
  referenced_entity_id: string;
  position: number;
  reference_target_key: string;
  reference_multiple: boolean;
  referenced_table_entity_id: null;
};
type ColumnBinding = {
  organization_id: string;
  id: string;
  reference_target_table_id: null;
  reference_target_key: string;
  reference_multiple: boolean;
};
type TableCount = { organization_id: string; entity_id: string; row_count: number };

async function legacyData(sql: postgres.Sql) {
  const tables = await sql`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`;
  const snapshot: Record<string, postgres.JSONValue[]> = {};
  for (const { table_name: table } of tables) {
    // Compare old data; derived reference columns are checked separately.
    let excluded: string[] = [];
    if (table === "table_columns")
      excluded = ["reference_target_table_id", "reference_target_key", "reference_multiple"];
    if (table === "table_row_references")
      excluded = ["referenced_table_entity_id", "reference_target_key", "reference_multiple"];
    const rows = await sql`SELECT to_jsonb(t) - ${excluded}::text[] AS row
      FROM ${sql(table)} t ORDER BY (to_jsonb(t) - ${excluded}::text[])::text`;
    snapshot[table] = rows.map(({ row }) => row);
  }
  return snapshot;
}

async function extensionSchema(sql: postgres.Sql) {
  const names = [
    "object_extension_fields",
    "object_extension_references",
    "object_extension_schemas",
    "object_extension_values",
  ];
  expect(
    (
      await sql`SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ${sql(names)} ORDER BY table_name`
    ).map(({ table_name }) => table_name),
  ).toEqual(names);
  const constraints = await sql`SELECT conname FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND conname IN (
      'table_row_references_binding_fk', 'table_row_references_target_row_fk',
      'table_row_references_cardinality_check', 'table_row_references_cell_position_unique',
      'obj_ext_refs_source_fk', 'obj_ext_refs_field_fk', 'obj_ext_refs_target_fk',
      'obj_ext_values_entity_fk', 'obj_ext_values_schema_fk',
      'obj_ext_refs_target_container_fk', 'obj_ext_refs_target_type_fk')`;
  expect(constraints).toHaveLength(11);
  expect(
    await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'object_extension_references' AND is_generated = 'ALWAYS'
      AND column_name IN ('referenced_table_entity_id', 'referenced_entity_type')`,
  ).toHaveLength(2);
  for (const name of names) expect(await sql`SELECT * FROM ${sql(name)}`).toHaveLength(0);
  expect(await sql`SELECT * FROM agent_object_bindings`).toHaveLength(0);
}

async function triggers(sql: postgres.Sql) {
  return [
    ...(await sql`SELECT c.relname AS table_name, t.tgname AS name, t.tgenabled AS enabled,
      pg_get_triggerdef(t.oid) AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    ORDER BY c.relname, t.tgname`),
  ];
}

test("0088 databases preserve populated tables and ordered references through the latest migration", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    let before: Record<string, postgres.JSONValue[]> = {};
    let beforeTriggers: Awaited<ReturnType<typeof triggers>> = [];
    let migrationCount = 0;
    const expectedReferences: Reference[] = [];
    const expectedColumns: ColumnBinding[] = [];
    const expectedCounts: TableCount[] = [];
    await upgrade({
      after: "0088_external_assistants",
      run: async () => {
        for (const org of ["object-upgrade-a", "object-upgrade-b"]) {
          await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
          const entity = async (type: string, title: string, container?: string) => {
            const id = crypto.randomUUID();
            await sql`INSERT INTO entities
              (entity_id, organization_id, entity_type, access_entity_id, title, created_at, updated_at)
              VALUES (${id}, ${org}, ${type}, ${container ?? id}, ${title},
                '2026-10-01T09:00:00Z', '2026-10-02T10:00:00Z')`;
            return id;
          };
          const table = await entity("table", "Existing records");
          const empty = await entity("table", "Empty table");
          await sql`INSERT INTO data_tables
            (entity_id, organization_id, row_count, schema_version, views)
            VALUES (${table}, ${org}, 2, 7, '[{"id":"saved-view","name":"Existing view"}]'),
              (${empty}, ${org}, 0, 3, '[]')`;
          expectedCounts.push(
            { organization_id: org, entity_id: table, row_count: 2 },
            { organization_id: org, entity_id: empty, row_count: 0 },
          );
          const rows = [
            await entity("table_row", "Existing row", table),
            await entity("table_row", "Second row", table),
          ];
          const text = crypto.randomUUID();
          const multi = crypto.randomUUID();
          const single = crypto.randomUUID();
          const implicitSingle = crypto.randomUUID();
          const definitions = [
            { id: text, name: "Notes", type: "text" },
            { id: multi, name: "Many", type: "record", types: ["contact"], multiple: true },
            { id: single, name: "One", type: "record", types: ["contact"], multiple: false },
            { id: implicitSingle, name: "Default one", type: "record", types: ["table_row"] },
          ];
          for (const [position, definition] of definitions.entries()) {
            await sql`INSERT INTO table_columns
              (id, organization_id, table_entity_id, position, definition)
              VALUES (${definition.id}, ${org}, ${table}, ${position}, ${sql.json(definition)})`;
            expectedColumns.push({
              organization_id: org,
              id: definition.id,
              reference_target_table_id: null,
              reference_target_key: zero,
              reference_multiple:
                definition.type === "record" && "multiple" in definition
                  ? (definition.multiple ?? false)
                  : false,
            });
          }
          await sql`UPDATE data_tables SET primary_column_id = ${text} WHERE entity_id = ${table}`;
          for (const [index, row] of rows.entries())
            await sql`INSERT INTO table_rows
              (entity_id, organization_id, table_entity_id, values, version)
              VALUES (${row!}, ${org}, ${table}, ${sql.json({ [text]: `Saved ${index}` })}, 11)`;
          const contacts = [
            await entity("contact", "First contact"),
            await entity("contact", "Second contact"),
          ];
          for (const contact of contacts)
            await sql`INSERT INTO contacts (entity_id, organization_id, notes)
              VALUES (${contact!}, ${org}, 'Keep contact notes')`;
          // Insert in the opposite order to the cell order.
          for (const [column, target, position, multiple] of [
            [multi, contacts[0]!, 1, true],
            [multi, contacts[1]!, 0, true],
            [single, contacts[0]!, 0, false],
            [implicitSingle, rows[1]!, 0, false],
          ] as const) {
            await sql`INSERT INTO table_row_references
              (organization_id, table_entity_id, row_entity_id, column_id, referenced_entity_id, position)
              VALUES (${org}, ${table}, ${rows[0]!}, ${column}, ${target}, ${position})`;
            expectedReferences.push({
              organization_id: org,
              table_entity_id: table,
              row_entity_id: rows[0]!,
              column_id: column,
              referenced_entity_id: target,
              position,
              reference_target_key: zero,
              reference_multiple: multiple,
              referenced_table_entity_id: null,
            });
          }
        }
        before = await legacyData(sql);
        beforeTriggers = await triggers(sql);
        const [history] =
          await sql`SELECT count(*)::integer AS count FROM drizzle.__drizzle_migrations`;
        migrationCount = history!.count;
      },
    });

    const after = await legacyData(sql);
    for (const [table, rows] of Object.entries(before)) expect(after[table]).toEqual(rows);
    expect(await triggers(sql)).toEqual(beforeTriggers);
    const [history] =
      await sql`SELECT count(*)::integer AS count FROM drizzle.__drizzle_migrations`;
    expect(history!.count).toBe(migrationCount + 1);
    const sort = (rows: object[]) =>
      rows
        .map((row) =>
          JSON.stringify(Object.entries(row).sort(([left], [right]) => left.localeCompare(right))),
        )
        .sort((left, right) => left.localeCompare(right));
    expect(sort([...(await sql`SELECT * FROM table_row_references`)])).toEqual(
      sort(expectedReferences),
    );
    expect(
      sort([
        ...(await sql`SELECT organization_id, id, reference_target_table_id,
        reference_target_key, reference_multiple FROM table_columns`),
      ]),
    ).toEqual(sort(expectedColumns));
    expect(
      sort([...(await sql`SELECT organization_id, entity_id, row_count FROM data_tables`)]),
    ).toEqual(sort(expectedCounts));
    await extensionSchema(sql);
    const [countCheck] = await sql`SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE conname = 'data_tables_row_count_check'`;
    expect(countCheck!.definition).not.toContain("10000");
    expect(countCheck!.definition).toContain(">= 0");
    const source = expectedReferences[0]!;
    const foreign = expectedReferences[4]!;
    expect(
      sql.begin(async (tx) => {
        await tx`INSERT INTO table_row_references
          (organization_id, table_entity_id, row_entity_id, column_id,
            referenced_entity_id, position, reference_multiple)
          VALUES (${String(source.organization_id)}, ${String(source.table_entity_id)},
            ${String(source.row_entity_id)}, ${String(source.column_id)},
            ${String(foreign.referenced_entity_id)}, 2, true)`;
      }),
    ).rejects.toMatchObject({ code: "23503" });
    const single = expectedReferences[2]!;
    expect(
      sql.begin(async (tx) => {
        await tx`UPDATE table_row_references SET position = 1
          WHERE organization_id = ${String(single.organization_id)}
            AND row_entity_id = ${String(single.row_entity_id)}
            AND column_id = ${String(single.column_id)}`;
      }),
    ).rejects.toMatchObject({ code: "23514" });
    expect(sort([...(await sql`SELECT * FROM table_row_references`)])).toEqual(
      sort(expectedReferences),
    );
  });
}, 60_000);

test("the combined schema stores extension values and broad references while enforcing table targets", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const broad = crypto.randomUUID();
    const single = crypto.randomUUID();
    const bound = crypto.randomUUID();
    const scalar = crypto.randomUUID();
    const expectedKinds: { organization_id: string; field_id: string; kind: string }[] = [];
    const expectedReferences: {
      organization_id: string;
      object_key: string;
      entity_id: string;
      field_id: string;
      kind: string;
      referenced_entity_id: string;
      position: number;
      referenced_table_entity_id: string | null;
      referenced_entity_type: string | null;
    }[] = [];
    await upgrade();
    for (const org of ["extension-upgrade-a", "extension-upgrade-b"]) {
      await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
      const entity = async (type: string, container?: string) => {
        const id = crypto.randomUUID();
        await sql`INSERT INTO entities
              (entity_id, organization_id, entity_type, access_entity_id, title, created_at, updated_at)
              VALUES (${id}, ${org}, ${type}, ${container ?? id}, 'Preserve this header',
                '2026-11-01T09:00:00Z', '2026-11-02T10:00:00Z')`;
        return id;
      };
      const source = await entity("contact");
      const target = await entity("contact");
      await sql`INSERT INTO contacts (entity_id, organization_id, notes) VALUES
            (${source}, ${org}, 'Source notes'), (${target}, ${org}, 'Target notes')`;
      const table = await entity("table");
      const otherTable = await entity("table");
      await sql`INSERT INTO data_tables (entity_id, organization_id, row_count)
            VALUES (${table}, ${org}, 1), (${otherTable}, ${org}, 1)`;
      const row = await entity("table_row", table);
      const otherRow = await entity("table_row", otherTable);
      await sql`INSERT INTO table_rows (entity_id, organization_id, table_entity_id, values, version)
            VALUES (${row}, ${org}, ${table}, '{"saved":"target"}', 5),
              (${otherRow}, ${org}, ${otherTable}, '{"saved":"other target"}', 6)`;
      await sql`INSERT INTO object_extension_schemas
            (organization_id, object_key, revision, write_revision) VALUES (${org}, 'contact', 8, 13)`;
      for (const definition of [
        { id: scalar, name: "Notes", type: "text" },
        {
          id: broad,
          name: "Broad",
          type: "record",
          types: ["contact", "table_row"],
          multiple: true,
        },
        { id: single, name: "One", type: "record", types: ["contact"], multiple: false },
        {
          id: bound,
          name: "Exact table",
          type: "record",
          types: ["table_row"],
          multiple: true,
          reference: {
            target: { type: "table", tableId: table },
            inverse: "referenced_by_extension",
          },
        },
      ]) {
        await sql`INSERT INTO object_extension_fields
              (organization_id, object_key, field_id, owner, definition)
              VALUES (${org}, 'contact', ${definition.id}, 'workspace', ${sql.json(definition)})`;
        expectedKinds.push({
          organization_id: org,
          field_id: definition.id,
          kind: definition.id === bound ? `record:${table}` : definition.type,
        });
      }
      await sql`INSERT INTO object_extension_values
            (entity_id, organization_id, object_key, values, version)
            VALUES (${source}, ${org}, 'contact', ${sql.json({ [scalar]: "Keep scalar value" })}, 21)`;
      for (const [field, referenced, position] of [
        [broad, target, 1],
        [broad, otherRow, 0],
        [single, target, 0],
        [bound, row, 0],
      ] as const) {
        await sql`INSERT INTO object_extension_references
              (organization_id, object_key, entity_id, field_id, kind, referenced_entity_id, position)
              VALUES (${org}, 'contact', ${source}, ${field},
                ${field === bound ? `record:${table}` : "record"}, ${referenced}, ${position})`;
        expectedReferences.push({
          organization_id: org,
          object_key: "contact",
          entity_id: source,
          field_id: field,
          kind: field === bound ? `record:${table}` : "record",
          referenced_entity_id: referenced,
          position,
          referenced_table_entity_id: field === bound ? table : null,
          referenced_entity_type: field === bound ? "table_row" : null,
        });
      }
    }
    expect([...(await sql`SELECT values, version FROM object_extension_values`)]).toEqual([
      { values: { [scalar]: "Keep scalar value" }, version: 21 },
      { values: { [scalar]: "Keep scalar value" }, version: 21 },
    ]);
    const byField = (
      left: { organization_id: string; field_id: string },
      right: { organization_id: string; field_id: string },
    ) =>
      left.organization_id.localeCompare(right.organization_id) ||
      left.field_id.localeCompare(right.field_id);
    expect(
      [
        ...(await sql<{ organization_id: string; field_id: string; kind: string }[]>`
        SELECT organization_id, field_id, kind FROM object_extension_fields`),
      ].sort(byField),
    ).toEqual(expectedKinds.sort(byField));
    const byReference = (
      left: { organization_id: string; field_id: string; position: number },
      right: { organization_id: string; field_id: string; position: number },
    ) => byField(left, right) || left.position - right.position;
    expect(
      [
        ...(await sql<
          (typeof expectedReferences)[number][]
        >`SELECT * FROM object_extension_references`),
      ].sort(byReference),
    ).toEqual(expectedReferences.sort(byReference));
    const exact = expectedReferences.find((reference) => reference.field_id === bound)!;
    const otherRow = expectedReferences.find(
      (reference) =>
        reference.organization_id === exact.organization_id &&
        reference.field_id === broad &&
        reference.position === 0,
    )!.referenced_entity_id;
    expect(
      sql.begin(async (tx) => {
        await tx`UPDATE object_extension_references SET referenced_entity_id = ${otherRow}
        WHERE organization_id = ${exact.organization_id} AND field_id = ${bound}`;
      }),
    ).rejects.toMatchObject({ code: "23503" });
    const contact = expectedReferences.find(
      (reference) =>
        reference.organization_id === exact.organization_id && reference.field_id === single,
    )!.referenced_entity_id;
    expect(
      sql.begin(async (tx) => {
        await tx`UPDATE object_extension_references SET referenced_entity_id = ${contact}
        WHERE organization_id = ${exact.organization_id} AND field_id = ${bound}`;
      }),
    ).rejects.toMatchObject({ code: "23503" });
    expect(
      [
        ...(await sql<
          (typeof expectedReferences)[number][]
        >`SELECT * FROM object_extension_references`),
      ].sort(byReference),
    ).toEqual(expectedReferences);
  });
}, 60_000);

test("fresh databases install the complete object extension and reference schema", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    await upgrade();
    await extensionSchema(sql);
    expect(await sql`SELECT * FROM table_row_references`).toHaveLength(0);
    expect(await sql`SELECT * FROM data_tables`).toHaveLength(0);
    expect(
      await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'table_columns' AND is_generated = 'ALWAYS'
        AND column_name IN ('reference_target_key', 'reference_multiple')`,
    ).toHaveLength(2);
  });
}, 60_000);

test("0088 subscriptions and records survive the combined migration and ordinary writes still work", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    let before: Record<string, postgres.JSONValue[]> = {};
    const owners: { organizationId: string; actorEntityId: string; userId: string }[] = [];
    await upgrade({
      after: "0088_external_assistants",
      run: async () => {
        for (const org of ["subscription-upgrade-a", "subscription-upgrade-b"]) {
          await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
          await sql`INSERT INTO "user" (id, name, email)
            VALUES (${org}, 'Existing owner', ${`${org}@example.com`})`;
          await sql`INSERT INTO member (id, user_id, organization_id, role)
            VALUES (${org}, ${org}, ${org}, 'owner')`;
          await sql`INSERT INTO organization_apps (organization_id, app_id, enabled)
            VALUES (${org}, 'tasks', true), (${org}, 'tables', true)`;
          const owner = crypto.randomUUID();
          const actor = crypto.randomUUID();
          const contact = crypto.randomUUID();
          const agent = crypto.randomUUID();
          const destination = crypto.randomUUID();
          for (const [id, type, title] of [
            [owner, "actor", "Owner"],
            [actor, "actor", "Existing agent"],
            [contact, "contact", "Existing contact"],
          ] as const)
            await sql`INSERT INTO entities
              (entity_id, organization_id, entity_type, access_entity_id, title, created_at, updated_at)
              VALUES (${id}, ${org}, ${type}, ${id}, ${title},
                '2026-11-01T09:00:00Z', '2026-11-02T10:00:00Z')`;
          await sql`INSERT INTO user_agents
            (id, user_id, organization_id, name, instructions, harness, avatar_code)
            VALUES (${agent}, ${org}, ${org}, 'Existing agent', 'Keep agent instructions', 'claude', '100000')`;
          await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
            VALUES (${owner}, ${org}, 'human', ${org}, NULL),
              (${actor}, ${org}, 'agent', NULL, ${agent})`;
          await sql`INSERT INTO contacts (entity_id, organization_id, notes)
            VALUES (${contact}, ${org}, 'Keep existing record data')`;
          await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
            VALUES (${org}, ${contact}, ${owner}, 'owner')`;
          await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, created_by)
            VALUES (${destination}, ${org}, 'group', 'Existing reports', ${org})`;
          await sql`INSERT INTO messaging_participants
            (conversation_id, organization_id, actor_entity_id, actor_type, consented_at)
            VALUES (${destination}, ${org}, ${owner}, 'human', '2026-11-01T09:00:00Z'),
              (${destination}, ${org}, ${actor}, 'agent', '2026-11-01T09:00:00Z')`;
          for (const [scope, status] of [
            ["record", "active"],
            ["type", "paused"],
          ] as const)
            await sql`INSERT INTO agent_subscriptions
              (organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
                scope, scope_entity_id, entity_types, groups, changed_fields, status,
                pause_reason, paused_at, created_by, instructions, destination_conversation_id,
                revision, standing, events_matched, events_skipped, created_at, updated_at)
              VALUES (${org}, ${agent}, ${actor}, ${org}, ${scope},
                ${scope === "record" ? contact : null},
                ${sql.json(scope === "type" ? ["task"] : [])}, '["content"]', '["title"]', ${status},
                ${status === "paused" ? "owner" : null},
                ${status === "paused" ? "2026-11-03T09:00:00Z" : null},
                'owner', 'Keep standing instructions', ${destination},
                7, true, 12, 3, '2026-11-01T09:00:00Z', '2026-11-02T10:00:00Z')`;
          owners.push({ organizationId: org, actorEntityId: owner, userId: org });
        }
        before = await legacyData(sql);
      },
    });
    const after = await legacyData(sql);
    for (const [table, rows] of Object.entries(before))
      for (const row of rows) expect(after[table]).toContainEqual(row);
    const originalNames = [
      "agent_object_bindings_organization_id_subscription_id_agent_subscriptions_organization_id_id_fk",
      "agent_object_bindings_definition_organization_id_definition_entity_id_data_tables_organization_id_entity_id_fk",
    ];
    const constraints = await sql<{ conname: string; confdeltype: string; definition: string }[]>`
      SELECT conname, confdeltype, pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid = 'agent_object_bindings'::regclass AND contype = 'f' ORDER BY conname`;
    expect(constraints.map(({ conname }) => conname)).toEqual(
      originalNames
        .map((name) => name.slice(0, 63))
        .sort((left, right) => left.localeCompare(right)),
    );
    expect(new Set(constraints.map(({ conname }) => conname)).size).toBe(2);
    expect(constraints.find(({ confdeltype }) => confdeltype === "c")?.definition).toContain(
      "REFERENCES agent_subscriptions(organization_id, id) ON DELETE CASCADE",
    );
    expect(constraints.find(({ confdeltype }) => confdeltype === "n")?.definition).toContain(
      "REFERENCES data_tables(organization_id, entity_id) ON DELETE SET NULL",
    );
    const [database] = await sql`SELECT current_database() AS name`;
    const url = testDatabaseURL();
    url.pathname = `/${database!.name}`;
    const connection = createDatabase({ connectionString: url.href, maxConnections: 1 });
    try {
      for (const owner of owners) {
        const written = await commit(connection.db, async (tx) => {
          const context = new RepositoryContext(tx, owner);
          const project = await projectRepository(context).create({ name: "Ordinary project" });
          const task = await taskRepository(context).create({
            projectEntityId: project.entityId,
            title: "Ordinary task",
          });
          await taskRepository(context).update(task.entityId, { title: "Updated task" });
          expect((await taskRepository(context).get(task.entityId)).title).toBe("Updated task");
          const field = crypto.randomUUID();
          const tables = tablesRepository(context);
          const table = await tables.create(
            createTable.parse({
              requestId: crypto.randomUUID(),
              name: "Ordinary table",
              columns: [{ id: field, name: "Name", type: "text" }],
            }),
          );
          const created = await tables.mutate(
            mutateRows.parse({
              requestId: crypto.randomUUID(),
              tableId: table.entityId,
              expectedSchemaVersion: 1,
              mutations: [{ action: "create", values: { [field]: "Original" } }],
            }),
          );
          const edited = await tables.mutate(
            mutateRows.parse({
              requestId: crypto.randomUUID(),
              tableId: table.entityId,
              expectedSchemaVersion: 1,
              mutations: [
                {
                  action: "update",
                  rowId: created.rows[0]!.entityId,
                  expectedVersion: 1,
                  set: { [field]: "Updated" },
                },
              ],
            }),
          );
          expect(edited.rows[0]!.values[field]).toBe("Updated");
          return task.entityId;
        });
        expect(
          await sql`SELECT action FROM entity_activity WHERE organization_id = ${owner.organizationId}
          AND entity_id = ${written.result} AND action = 'title_changed'`,
        ).toHaveLength(1);
      }
    } finally {
      await connection.close();
    }
    const subscriptions = (await legacyData(sql)).agent_subscriptions!;
    for (const subscription of before.agent_subscriptions!)
      expect(subscriptions).toContainEqual(subscription);
  });
}, 60_000);
