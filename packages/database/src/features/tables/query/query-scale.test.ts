import { createTable, queryRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { fieldColumnName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { tablesRepository } from "../repository";
import { dataTables, tableRows } from "../schema";
import { tableStorage } from "../storage/rows";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("wide tables filter, sort and hydrate bounded pages without losing null rows", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repo = tablesRepository(ctx);
  const columns = Array.from({ length: 30 }, (_, index) => ({
    id: crypto.randomUUID(),
    name: `Number ${index}`,
    type: "number" as const,
  }));
  const table = await repo.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Query spike", columns }),
  );
  const sortColumn = columns[0]!,
    filterColumn = columns[1]!;
  const storage = tableStorage(f.orgA, table.entityId);
  // Three repeats of each sort key put a tie across the 50-row cursor boundary.
  const rowCount = process.env.DATABASE_BASELINES === "1" ? 10_000 : 3_000;
  const values = sql.join(
    columns.map((_, index) =>
      index === 0
        ? sql`CASE WHEN source.position % 5 = 0 THEN NULL::double precision
          ELSE ((source.position + ${index}::int) % 1000)::double precision END`
        : sql`((source.position + ${index}::int) % 1000)::double precision`,
    ),
    sql`, `,
  );
  await f.db.execute(sql`
    WITH source AS (
      SELECT gen_random_uuid() AS id, position FROM generate_series(1, ${rowCount}::int) AS position
    ), inserted AS (
      INSERT INTO ${entities} (entity_id, organization_id, entity_type, access_entity_id)
      SELECT id, ${f.orgA}, 'table_row', ${table.entityId}::uuid FROM source
      RETURNING entity_id
    ), metadata AS (
      INSERT INTO ${tableRows} (entity_id, organization_id, table_entity_id)
      SELECT source.id, ${f.orgA}, ${table.entityId}::uuid
      FROM source JOIN inserted ON inserted.entity_id = source.id RETURNING entity_id
    )
    INSERT INTO ${storage.table} (entity_id, organization_id, table_entity_id,
      ${sql.join(
        columns.map((column) => sql.identifier(fieldColumnName(column.id))),
        sql`, `,
      )})
    SELECT source.id, ${f.orgA}, ${table.entityId}::uuid, ${values}
    FROM source JOIN metadata ON metadata.entity_id = source.id
  `);
  // Statistics from before the bulk load say every access container is unique. Foreign-key checks
  // then probe all rows by their shared container, and the next reset can pass the test timeout.
  await f.db.execute(sql`ANALYZE ${entities}, ${tableRows}, ${storage.table}`);
  await f.db.update(dataTables).set({ rowCount }).where(eq(dataTables.entityId, table.entityId));
  const input = queryRows.parse({
    tableId: table.entityId,
    sort: { fieldId: sortColumn.id, direction: "asc" },
    filters: [{ fieldId: filterColumn.id, operator: "gte", value: 500 }],
    columnIds: [sortColumn.id, filterColumn.id],
    limit: 50,
  });
  const page = await repo.query(input);
  expect(page.rows).toHaveLength(50);
  expect(page.rows.every((row) => Number(row.values[filterColumn.id]) >= 500)).toBe(true);
  expect(page.rows.every((row) => Object.keys(row.values).length <= 2)).toBe(true);
  expect(page.nextCursor).not.toBeNull();
  const next = await repo.query({ ...input, cursor: page.nextCursor! });
  expect(next.rows).toHaveLength(50);
  const firstIds = new Set(page.rows.map((row) => row.entityId));
  expect(next.rows.every((row) => !firstIds.has(row.entityId))).toBe(true);
  const rows = [...page.rows, ...next.rows];
  const sortValues = rows.map((row) => Number(row.values[sortColumn.id]));
  expect(sortValues).toEqual(sortValues.toSorted((a, b) => a - b));
  for (let index = 1; index < rows.length; index++) {
    if (sortValues[index] === sortValues[index - 1])
      expect(rows[index]!.entityId > rows[index - 1]!.entityId).toBe(true);
  }
  const empty = await repo.query(
    queryRows.parse({
      tableId: table.entityId,
      filters: [{ fieldId: sortColumn.id, operator: "is_empty" }],
      limit: 50,
    }),
  );
  expect(empty.rows).toHaveLength(50);
  expect(empty.rows.every((row) => row.values[sortColumn.id] === undefined)).toBe(true);
});
