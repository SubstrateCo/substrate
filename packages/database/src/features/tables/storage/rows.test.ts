import {
  columnDefinition,
  createTable,
  mutateRows,
  updateTable,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import {
  fieldColumnName,
  objectTableName,
  workspaceSchemaName,
} from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { discardEffects } from "../../../testing/database/connection";
import { setupDatabase } from "../../../testing/database/database";
import { setupPurgeRuntime } from "../../../testing/purge-runtime";
import { rejection } from "../../../testing/rejection";
import { purgeOrganization } from "../../organization-purge/purge";
import { verifyWorkspaceRuntime } from "../../workspace-schema/runtime-readiness";
import { tablesRepository } from "../repository";
import { tableStorage } from "./rows";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const runtime = setupPurgeRuntime();

async function tracker(organizationId = f.orgA, actorEntityId = f.alice) {
  await f.db.insert(organizationApps).values({ organizationId, appId: "tables", enabled: true });
  const repo = tablesRepository(
    new RepositoryContext(discardEffects(runtime().db), { organizationId, actorEntityId }),
  );
  const columns = [
    { type: "text" },
    { type: "number" },
    { type: "checkbox" },
    { type: "date" },
    { type: "datetime" },
    { type: "multi_select", options: [] },
  ].map((definition) =>
    columnDefinition.parse({ ...definition, id: crypto.randomUUID(), name: definition.type }),
  );
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Physical cells",
      columns,
    }),
  );
  const write = (mutations: unknown[], expectedSchemaVersion = 1) =>
    repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion,
        mutations,
      }),
    );
  return { repo, table, columns, write, storage: tableStorage(organizationId, table.entityId) };
}

test("custom table scalars use native columns, preserve sparse cells, and have no JSON payload", async () => {
  const { columns, write, storage } = await tracker();
  const [text, number, checkbox, date, datetime, tags] = columns;
  const values = {
    [text!.id]: "O'Brien",
    [number!.id]: 0,
    [checkbox!.id]: false,
    [date!.id]: "2028-02-29",
    [datetime!.id]: "2026-01-01T01:00:00+01:00",
    [tags!.id]: [],
  };
  const created = await write([{ action: "create", values }]);
  const [stored] = await f.db.execute(sql`SELECT
    pg_typeof(${storage.cell(number!)})::text AS number_type,
    pg_typeof(${storage.cell(checkbox!)})::text AS checkbox_type,
    pg_typeof(${storage.cell(date!)})::text AS date_type,
    pg_typeof(${storage.cell(datetime!)})::text AS datetime_type,
    pg_typeof(${storage.cell(tags!)})::text AS tags_type,
    ${storage.values(columns)} AS values FROM ${storage.table}`);
  expect(stored).toEqual({
    number_type: "double precision",
    checkbox_type: "boolean",
    date_type: "date",
    datetime_type: "timestamp with time zone",
    tags_type: "text[]",
    values: { ...values, [datetime!.id]: "2026-01-01T00:00:00.000Z" },
  });
  const [payload] = await f.db.execute(sql`SELECT count(*)::integer AS count
    FROM pg_catalog.pg_attribute WHERE attrelid = 'public.table_rows'::regclass AND attname = 'values'
      AND NOT attisdropped`);
  expect(payload?.count).toBe(0);
  const updated = await write([
    {
      action: "update",
      rowId: created.rows[0]!.entityId,
      expectedVersion: 1,
      set: { [number!.id]: 12 },
      clear: [text!.id],
    },
  ]);
  expect(updated.rows[0]!.values).toEqual({
    [number!.id]: 12,
    [checkbox!.id]: false,
    [date!.id]: "2028-02-29",
    [datetime!.id]: "2026-01-01T00:00:00.000Z",
    [tags!.id]: [],
  });
  expect((await verifyWorkspaceRuntime(runtime().db, f.orgA)).status).toBe("safe");
  expect(
    (await f.db.execute(sql`SELECT count(*)::integer AS count FROM ${storage.table}`))[0]?.count,
  ).toBe(1);
});

test("catalog DDL is trigger-only and a rename preserves physical values", async () => {
  const { table, repo, columns, write, storage } = await tracker();
  const text = columns[0]!;
  await write([{ action: "create", values: { [text.id]: "Kept" } }]);
  await rejection(runtime().db.execute(sql`ALTER TABLE ${storage.table} ADD COLUMN injected text`));
  await rejection(
    runtime().db.execute(
      sql`SELECT public.workspace_table_storage(${f.orgA}, ${table.entityId}::uuid)`,
    ),
  );
  const added = columnDefinition.parse({ id: crypto.randomUUID(), name: "New", type: "number" });
  await repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...text, name: "Renamed" }, ...columns.slice(1), added],
    }),
  );
  const rows = await repo.query({ tableId: table.entityId, filters: [], sort: null, limit: 50 });
  expect(rows.rows[0]!.values).toEqual({ [text.id]: "Kept" });
  const [physical] = await f.db.execute(
    sql`SELECT ${storage.cell(added)} IS NULL AS empty FROM ${storage.table}`,
  );
  expect(physical?.empty).toBe(true);
});

test("a blocked scalar addition hits the DDL lock cap, rolls back and permits retry", async () => {
  const { table, columns, storage, repo } = await tracker();
  const added = columnDefinition.parse({ id: crypto.randomUUID(), name: "Cost", type: "number" });
  const input = updateTable.parse({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    columns: [...columns, added],
  });
  const ctx = new RepositoryContext(discardEffects(runtime().db), {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  await f.db.transaction(async (reader) => {
    await reader.execute(sql`SELECT * FROM ${storage.table} LIMIT 1`);
    const error = await rejection(
      ctx.transaction(async (tx) => {
        await tx.db.execute(sql`SET LOCAL lock_timeout = '0'`);
        await tx.db.execute(sql`SET LOCAL statement_timeout = '2s'`);
        await tablesRepository(tx).update(input);
      }),
    );
    expect(error).toMatchObject({ cause: { code: "55P03" } });
  });
  expect(await repo.get(table.entityId)).toMatchObject({ schemaVersion: 1, columns });
  expect(await repo.update(input)).toMatchObject({ schemaVersion: 2, columns: input.columns });
  await f.db.execute(sql`SELECT ${storage.cell(added)} FROM ${storage.table}`);
});

test("renaming one of six columns rewrites only that definition", async () => {
  const { table, columns, repo } = await tracker();
  const versions = async () =>
    new Map(
      (
        await f.db.execute<{ id: string; version: string }>(sql`
        SELECT id, xmin::text AS version FROM table_columns
        WHERE organization_id = ${f.orgA} AND table_entity_id = ${table.entityId}
      `)
      ).map(({ id, version }) => [id, version]),
    );
  const before = await versions();
  const renamed = { ...columns[1]!, name: "Amount" };
  await repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      columns: columns.map((column) => (column.id === renamed.id ? renamed : column)),
    }),
  );
  expect((await repo.get(table.entityId)).columns[1]).toEqual(renamed);
  const after = await versions();
  expect([...before.keys()].filter((id) => before.get(id) !== after.get(id))).toEqual([renamed.id]);
});

test("typed writes roll back with failed row version claims", async () => {
  const { columns, write, storage } = await tracker();
  const text = columns[0]!;
  const created = await write([
    { action: "create", values: { [text.id]: "First" } },
    { action: "create", values: { [text.id]: "Second" } },
  ]);
  const before = await f.db.execute(sql`SELECT entity_id, ${storage.values(columns)} AS values
    FROM ${storage.table} ORDER BY entity_id`);
  await rejection(
    write([
      {
        action: "update",
        rowId: created.rows[0]!.entityId,
        expectedVersion: 1,
        set: { [text.id]: "Changed" },
      },
      {
        action: "update",
        rowId: created.rows[1]!.entityId,
        expectedVersion: 2,
        set: { [text.id]: "Stale" },
      },
    ]),
  );
  expect(
    await f.db.execute(sql`SELECT entity_id, ${storage.values(columns)} AS values
    FROM ${storage.table} ORDER BY entity_id`),
  ).toEqual(before);
});

test("runtime readiness rejects a mismatched scalar column", async () => {
  const { storage, columns } = await tracker();
  const rollback = new Error("discard physical column change");
  const result = await rejection(
    f.db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE ${storage.table} ALTER COLUMN
      ${sql.identifier(fieldColumnName(columns[1]!.id))} TYPE integer`);
      await tx.execute(sql`SET LOCAL ROLE ${runtime().role}`);
      expect((await verifyWorkspaceRuntime(tx, f.orgA)).status).toBe("unsafe");
      throw rollback;
    }),
  );
  if (result !== rollback) throw result;
});

test("organization purge drops its physical custom tables and preserves another workspace", async () => {
  const first = await tracker();
  const other = await tracker(f.orgB, f.outsider);
  await first.write([{ action: "create", values: { [first.columns[0]!.id]: "Remove" } }]);
  await other.write([{ action: "create", values: { [other.columns[0]!.id]: "Keep" } }]);
  await purgeOrganization(runtime().db, f.orgA);
  const name = `${workspaceSchemaName({ organizationId: f.orgA })}.${objectTableName(first.table.entityId)}`;
  expect((await f.db.execute(sql`SELECT to_regclass(${name}) AS table`))[0]?.table).toBeNull();
  expect(
    (await other.repo.query({ tableId: other.table.entityId, filters: [], sort: null, limit: 50 }))
      .rows[0]!.values,
  ).toEqual({ [other.columns[0]!.id]: "Keep" });
});
