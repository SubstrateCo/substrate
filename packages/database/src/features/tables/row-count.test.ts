import { createTable, mutateRows, queryRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ConflictError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { tablesRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("normal bounded writes exceed 10,000 rows with exact counts and complete cursor pages", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const repo = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const numberId = crypto.randomUUID();
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Growing table",
      columns: [{ id: numberId, name: "Sequence", type: "number" }],
    }),
  );
  const write = (mutations: unknown[]) =>
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      mutations,
    });
  const create = (value: number) => ({
    action: "create",
    values: { [numberId]: value },
  });
  const createdIds = new Set<string>();
  for (let start = 1; start <= 10_000; start += 100) {
    const result = await repo.mutate(
      write(Array.from({ length: 100 }, (_, index) => create(start + index))),
    );
    for (const row of result.rows) createdIds.add(row.entityId);
  }
  expect((await repo.get(table.entityId)).rowCount).toBe(10_000);
  const extra = [write([create(10_001)]), write([create(10_002)])];
  const concurrent = await Promise.allSettled(extra.map((input) => repo.mutate(input)));
  const committed = concurrent.filter((result) => result.status === "fulfilled");
  expect(committed.length).toBeGreaterThan(0);
  for (const result of concurrent)
    if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
  expect((await repo.get(table.entityId)).rowCount).toBe(10_000 + committed.length);
  expect(
    (
      await repo.query(
        queryRows.parse({
          tableId: table.entityId,
          filters: [{ fieldId: numberId, operator: "gte", value: 10_001 }],
        }),
      )
    ).rows,
  ).toHaveLength(committed.length);
  // Retry a conflicted claim and replay any committed request; each input must create exactly once.
  const results = [];
  for (const input of extra) results.push(await repo.mutate(input));
  for (const result of results) for (const row of result.rows) createdIds.add(row.entityId);
  expect(createdIds.size).toBe(10_002);
  expect((await repo.get(table.entityId)).rowCount).toBe(10_002);
  await repo.mutate(extra[0]!);
  expect((await repo.get(table.entityId)).rowCount).toBe(10_002);

  const seen = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await repo.query(
      queryRows.parse({ tableId: table.entityId, columnIds: [], limit: 100, cursor }),
    );
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.length).toBeLessThanOrEqual(100);
    for (const row of page.rows) {
      expect(seen.has(row.entityId)).toBe(false);
      expect(row.values).toEqual({});
      seen.add(row.entityId);
    }
    cursor = page.nextCursor ?? undefined;
    expect(++pages).toBeLessThanOrEqual(101);
  } while (cursor);
  expect(seen).toEqual(createdIds);

  const query = queryRows.parse({
    tableId: table.entityId,
    filters: [{ fieldId: numberId, operator: "gte", value: 9999 }],
    sort: { fieldId: numberId, direction: "asc" },
    limit: 2,
  });
  const first = await repo.query(query);
  expect(first.rows.map((row) => row.values[numberId])).toEqual([9999, 10_000]);
  expect(first.nextCursor).not.toBeNull();
  const last = await repo.query({ ...query, cursor: first.nextCursor! });
  expect(last.rows.map((row) => row.values[numberId])).toEqual([10_001, 10_002]);
  expect(last.nextCursor).toBeNull();

  const row = results[0]!.rows[0]!;
  const stale = write([
    create(10_003),
    { action: "delete", rowId: row.entityId, expectedVersion: row.version + 1 },
  ]);
  expect(await rejection(repo.mutate(stale))).toBeInstanceOf(ConflictError);
  expect((await repo.get(table.entityId)).rowCount).toBe(10_002);
  expect((await repo.getRow(table.entityId, row.entityId)).version).toBe(row.version);
  const deletion = write([{ action: "delete", rowId: row.entityId, expectedVersion: row.version }]);
  await repo.mutate(deletion);
  await repo.mutate(deletion);
  expect((await repo.get(table.entityId)).rowCount).toBe(10_001);
  expect(
    (
      await repo.query(
        queryRows.parse({
          tableId: table.entityId,
          filters: [{ fieldId: numberId, operator: "gte", value: 10_001 }],
        }),
      )
    ).rows.map((item) => item.values[numberId]),
  ).toEqual([10_002]);
}, 120_000);
