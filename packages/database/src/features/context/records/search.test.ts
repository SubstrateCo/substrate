import { mutateRows } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { wordPrefixQuery } from "../../../core/search/matching";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { tablesRepository } from "../../tables/repository";
import { searchRecords } from "./search";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a blank-titled row is found by its displayed fallback in name and content search", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const table = await recordFixtures.table(ctx);
  const { rows } = await tablesRepository(ctx).mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    }),
  );
  for (const match of ["name", "content"] as const) {
    const found = await searchRecords(ctx, {
      types: ["table_row"],
      query: "Untitled",
      words: wordPrefixQuery("Untitled"),
      match,
      order: { by: "id" },
      limit: 10,
    });
    expect(found.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: rows[0]!.entityId, title: "Untitled row" },
    ]);
  }
});

test("content search includes title words for record types without a content column", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const table = await recordFixtures.table(ctx);
  const find = (query: string) =>
    searchRecords(ctx, {
      types: ["table"],
      query,
      words: wordPrefixQuery(query),
      match: "content",
      order: { by: "id" },
      limit: 10,
    });
  expect((await find("track")).map((row) => row.id)).toEqual([table.entityId]);
  expect(await find("rack")).toEqual([]);
});
