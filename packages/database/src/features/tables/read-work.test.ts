import { createTable, mutateRows, queryRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { tablesRepository } from "./repository";
import { expect, test } from "bun:test";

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
  // Access, table, columns, rows and titles. Before: also members, actor and record cells (8).
  expect(names.statements).toBe(5);

  const all = await page();
  expect(all.result.rows.map((row) => row.values[owner.id])).toEqual([[f.alice], [f.alice]]);
  // Actor cells are read for the owner column; record cells still are not.
  expect(all.statements).toBe(6);

  const row = await measureDatabaseWork(() => repository.getRow(table.entityId, rows[0]!.entityId));
  expect(row.result).toMatchObject({
    entityId: rows[0]!.entityId,
    title: "Ada",
    values: { [name.id]: "Ada", [owner.id]: [f.alice] },
  });
  // Row access, columns, row, actor cells and title. Before: 9, with the table's access,
  // members and record cells.
  expect(row.statements).toBe(5);

  // Opening a row by its ID alone checks the row once. Before: a location check, then getRow.
  const opened = await measureDatabaseWork(() => repository.row(rows[0]!.entityId));
  expect(opened.result).toEqual(row.result);
  expect(opened.statements).toBe(5);

  // The table detail, which every table hint rereads, carries no people. Before: 6 statements,
  // one of them one row per person of the workspace. The people are their own read.
  const detail = await measureDatabaseWork(() => repository.get(table.entityId));
  expect(detail.result).toMatchObject({ entityId: table.entityId, name: "Leads" });
  expect(detail.statements).toBe(4);
  const people = await repository.availableActors(table.entityId);
  expect(people.map((person) => person.entityId)).toContain(f.alice);
});
