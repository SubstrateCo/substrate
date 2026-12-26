import { createTable, mutateRows, queryRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { pageStatement, recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { tablesRepository } from "./repository";
import { tableStorage } from "./storage/rows";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("a rows page and a row read only the cells their columns can hold", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const repository = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const name = { id: crypto.randomUUID(), name: "Name", type: "text" as const };
  const owner = {
    id: crypto.randomUUID(),
    name: "Owner",
    type: "actor" as const,
    multiple: false,
  };
  const table = await repository.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Leads", columns: [name, owner] }),
  );
  const { rows } = await repository.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: ["Ada", "Grace"].map((value) => ({
        action: "create",
        values: { [name.id]: value, [owner.id]: [f.alice] },
      })),
    }),
  );
  const page = (columnIds?: string[]) =>
    measureDatabaseWork(() =>
      repository.query(queryRows.parse({ tableId: table.entityId, columnIds })),
    );

  const names = await page([name.id]);
  expect(
    names.result.rows
      .map((row) => JSON.stringify(row.values[name.id]))
      .toSorted((a, b) => a.localeCompare(b)),
  ).toEqual(['"Ada"', '"Grace"']);
  expect(names.result.rows.every((row) => Object.keys(row.values).length === 1)).toBe(true);
  // Access, table, columns and rows (with joined titles). Before: 5 statements (separate title read).
  expect(names.statements).toBeLessThanOrEqual(4);

  const all = await page();
  expect(all.result.rows.map((row) => row.values[owner.id])).toEqual([[f.alice], [f.alice]]);
  // Actor cells are read for the owner column; record cells and separate titles are not.
  expect(all.statements).toBeLessThanOrEqual(5);

  const row = await measureDatabaseWork(() => repository.getRow(table.entityId, rows[0]!.entityId));
  expect(row.result).toMatchObject({
    entityId: rows[0]!.entityId,
    title: "Ada",
    values: { [name.id]: "Ada", [owner.id]: [f.alice] },
  });
  // Row access, columns, row and actor cells. Reuse the checked header instead of reading its title.
  expect(row.statements).toBeLessThanOrEqual(4);

  // Opening a row by its ID alone checks the row once. Before: a location check, then getRow.
  const opened = await measureDatabaseWork(() => repository.row(rows[0]!.entityId));
  expect(opened.result).toEqual(row.result);
  expect(opened.statements).toBeLessThanOrEqual(row.statements);

  // The table detail, which every table hint rereads, carries no people. Before: 6 statements,
  // one of them one row per person of the workspace. The people are their own read.
  const detail = await measureDatabaseWork(() => repository.get(table.entityId));
  expect(detail.result).toMatchObject({ entityId: table.entityId, name: "Leads" });
  expect(detail.statements).toBeLessThanOrEqual(4);
  const people = await repository.availableActors(table.entityId);
  expect(people.map((person) => person.entityId)).toContain(f.alice);
});

test("default table pagination bounds rows visited on first and cursor pages", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const name = { id: crypto.randomUUID(), name: "Name", type: "text" as const };
  const table = await tablesRepository(ctx).create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Big", columns: [name] }),
  );
  const storage = tableStorage(f.orgA, table.entityId);
  await f.db.execute(sql`WITH ids AS (SELECT gen_random_uuid() AS id FROM generate_series(1, 1000)),
    e AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'table_row', ${table.entityId}::uuid, 'Row'
      FROM ids RETURNING entity_id),
    r AS (
      INSERT INTO table_rows (organization_id, entity_id, table_entity_id)
      SELECT ${f.orgA}, entity_id, ${table.entityId}::uuid FROM e RETURNING entity_id)
    INSERT INTO ${storage.table} (organization_id, entity_id, table_entity_id)
    SELECT ${f.orgA}, entity_id, ${table.entityId}::uuid FROM r`);
  await f.db.execute(sql`ANALYZE entities, table_rows, ${storage.table}`);

  const recorded = recordQueries();
  const reader = tablesRepository(
    new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const first = await reader.query(queryRows.parse({ tableId: table.entityId, limit: 25 }));
  expect(first.rows).toHaveLength(25);
  expect(first.nextCursor).toBeTruthy();
  const stmt = pageStatement(recorded, "table_rows");
  const plan = await explainAnalyze(stmt.query, stmt.parameters);
  // Before using table_rows.entity_id directly instead of entity_id::text COLLATE "C",
  // Postgres scanned all 1,000 rows and performed a top-N Sort.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "table_rows")).toBeLessThan(60);
  const repository = tablesRepository(ctx);
  const input = queryRows.parse({ tableId: table.entityId, limit: 25 });
  await readBaseline("table page, 25 of 1000 rows", () => repository.query(input), first);

  // Seek near the end so scanning and discarding the prefix exceeds the same budget.
  let preceding = first;
  for (let i = 0; i < 8; i++) {
    preceding = await repository.query({ ...input, limit: 100, cursor: preceding.nextCursor! });
    expect(preceding.rows).toHaveLength(100);
    expect(preceding.nextCursor).toBeTruthy();
  }
  recorded.queries.length = 0;
  recorded.parameters.length = 0;
  const deepInput = { ...input, cursor: preceding.nextCursor! };
  const deep = await reader.query(deepInput);
  expect(deep.rows).toHaveLength(25);
  expect(deep.rows[0]!.entityId > preceding.rows.at(-1)!.entityId).toBe(true);
  const stmt2 = pageStatement(recorded, "table_rows");
  const plan2 = await explainAnalyze(stmt2.query, stmt2.parameters);
  expect(rowsVisited(plan2, (node) => node["Relation Name"] === "table_rows")).toBeLessThan(60);
  await readBaseline(
    "table cursor page, 25 after 825 of 1000 rows",
    () => repository.query(deepInput),
    deep,
  );
});
