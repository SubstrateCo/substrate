import { mutateRows } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { wordPrefixQuery } from "../../../core/search/matching";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited } from "../../../testing/plans";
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
  await f.db
    .execute(sql`INSERT INTO entities (organization_id, entity_type, access_entity_id, title)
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

test("task and project content search match the GIN description indexes instead of scanning every row", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({
    name: "Searchable project",
    description: "NeedleProjectToken alpha",
  });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Searchable task",
    description: "NeedleTaskToken beta",
  });
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT gen_random_uuid(), ${f.orgA}, 'task', ${project.entityId}::uuid, 'Noise ' || g
      FROM generate_series(1, 1500) g RETURNING entity_id)
    INSERT INTO tasks (organization_id, entity_id, project_entity_id, description)
    SELECT ${f.orgA}, entity_id, ${project.entityId}::uuid, 'Generic task body ' || entity_id::text
    FROM made`);
  await f.db.execute(sql`ANALYZE entities, tasks, projects`);

  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const foundTask = await searchRecords(ctx, {
    types: ["task"],
    query: "NeedleTaskToken",
    words: wordPrefixQuery("NeedleTaskToken"),
    match: "content",
    order: { by: "id" },
    limit: 10,
  });
  expect(foundTask.map((row) => row.id)).toEqual([task.entityId]);
  const taskPlan = await explainAnalyze(recorded.queries.at(-1)!, recorded.parameters.at(-1)!);
  const usedTaskGin = planNodes(taskPlan).some((node) =>
    JSON.stringify(node).includes("tasks_search_idx"),
  );
  // Before aligning searchDocument(tasks.description) with tasks_search_idx, Postgres scanned all
  // 1,500+ task rows and recomputed to_tsvector(title || ' ' || description) on every row.
  expect(usedTaskGin || rowsVisited(taskPlan, (n) => n["Relation Name"] === "tasks") < 50).toBe(
    true,
  );
  expect(rowsVisited(taskPlan, (n) => n["Relation Name"] === "tasks")).toBeLessThan(50);

  const foundProject = await searchRecords(ctx, {
    types: ["project"],
    query: "NeedleProjectToken",
    words: wordPrefixQuery("NeedleProjectToken"),
    match: "content",
    order: { by: "id" },
    limit: 10,
  });
  expect(foundProject.map((row) => row.id)).toEqual([project.entityId]);
});
