import {
  createTable,
  mutateRows,
  queryRows,
  updateTable,
  columnDefinition,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { resolveDefinition } from "./query/query";
import { tablesRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("internal definitions distinguish native record targets from exact table targets", () => {
  const tableId = crypto.randomUUID();
  const targetTableId = crypto.randomUUID();
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Customer",
    type: "record",
    types: ["table_row"],
    targetTableId,
  });
  const scope = { organizationId: f.orgA, actorEntityId: f.alice };
  const exact = resolveDefinition(
    [column],
    2,
    scope,
    tableId,
    null,
    new Map([[column.id, targetTableId]]),
  );
  expect(exact.references.get(column.id)).toEqual({
    fieldId: column.id,
    owner: { type: "workspace", tableId },
    cardinality: "one",
    target: { type: "table", tableId: targetTableId },
    inverse: "referenced_by_row",
  });
  const native = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Company",
    type: "record",
    types: ["company"],
  });
  expect(resolveDefinition([native], 1, scope, tableId).references.get(native.id)).toEqual({
    fieldId: native.id,
    owner: { type: "workspace", tableId },
    cardinality: "one",
    target: {
      type: "entities",
      types: ["company"],
    },
    inverse: "referenced_by_row",
  });
});

test("live Tables paths scope shared field IDs by definition and invalidate cursors on schema edits", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const repo = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const title = { id: crypto.randomUUID(), name: "Title", type: "text" };
  const rank = { id: crypto.randomUUID(), name: "Rank", type: "number" };
  const first = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "First",
      columns: [title, rank],
    }),
  );
  const second = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Second",
      columns: [title, rank],
    }),
  );
  const createRows = (tableId: string, prefix: string) =>
    repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId,
        expectedSchemaVersion: 1,
        mutations: [1, 2].map((value) => ({
          action: "create",
          values: { [title.id]: `${prefix} ${value}`, [rank.id]: value },
        })),
      }),
    );
  expect(first.columns).toEqual([columnDefinition.parse(title), columnDefinition.parse(rank)]);
  await createRows(first.entityId, "First");
  const secondRows = await createRows(second.entityId, "Second");
  const input = queryRows.parse({
    tableId: first.entityId,
    limit: 1,
    columnIds: [title.id],
    filters: [{ fieldId: rank.id, operator: "gte", value: 1 }],
    sort: { fieldId: rank.id, direction: "asc" },
  });
  const page = await repo.query(input);
  expect(page.rows.map((row) => row.values)).toEqual([{ [title.id]: "First 1" }]);
  expect(page.rows[0]!.title).toBe("First 1");
  expect(page.nextCursor).not.toBeNull();
  expect(
    (await repo.query({ ...input, cursor: page.nextCursor! })).rows.map((row) => row.values),
  ).toEqual([{ [title.id]: "First 2" }]);
  expect((await repo.row(secondRows.rows[0]!.entityId)).values).toEqual({
    [title.id]: "Second 1",
    [rank.id]: 1,
  });
  expect(
    (
      await rejection(
        repo.query({
          ...input,
          tableId: second.entityId,
          cursor: page.nextCursor!,
        }),
      )
    ).message,
  ).toContain("schema changed");
  await repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: first.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...title, name: "Renamed" }, rank],
    }),
  );
  expect((await rejection(repo.query({ ...input, cursor: page.nextCursor! }))).message).toContain(
    "schema changed",
  );
  expect((await repo.getRow(first.entityId, page.rows[0]!.entityId)).values).toEqual({
    [title.id]: "First 1",
    [rank.id]: 1,
  });
});
