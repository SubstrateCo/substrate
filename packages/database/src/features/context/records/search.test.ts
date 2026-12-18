import { mutateRows } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { wordPrefixQuery } from "../../../core/search/matching";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { tablesRepository } from "../../tables/repository";
import { searchRecords } from "./search";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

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

test("searching one type does not materialize all visible entities of other types", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const contact = await alice.contacts.create({ displayName: "NeedleContact" });
  await f.db.execute(sql`INSERT INTO entities (organization_id, entity_type, access_entity_id, title)
    SELECT ${f.orgA}, 'task', ${project.entityId}::uuid, 'Task ' || g
    FROM generate_series(1, 2000) g`);
  await f.db.execute(sql`ANALYZE entities`);

  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const found = await searchRecords(ctx, {
    types: ["contact"],
    query: "NeedleContact",
    words: wordPrefixQuery("NeedleContact"),
    match: "name",
    order: { by: "id" },
    limit: 10,
  });
  expect(found.map((row) => row.id)).toEqual([contact.entityId]);
  expect(recorded.queries).toHaveLength(1);
  // Before container-level pushdown, WITH visible_entities materialized all 2,000+ visible tasks.
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(100);
});
