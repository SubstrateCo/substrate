import { ActorRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited } from "../../testing/plans";
import { pageStatement, recordQueries } from "../../testing/queries";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("contact search reads matching names through the trigram index, not every entity", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'contact', id, 'Person ' || n FROM (
        SELECT gen_random_uuid() AS id, n FROM generate_series(1, 1000) n
      ) ids RETURNING entity_id
    )
    INSERT INTO contacts (entity_id, organization_id) SELECT entity_id, ${f.orgA} FROM made`);
  // Every record keeps its title in entities, so the search must not read the other records.
  await f.db
    .execute(sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
    SELECT gen_random_uuid(), ${f.orgA}, 'task', ${project.entityId}::uuid, 'Task ' || n
    FROM generate_series(1, 50000) n`);
  await f.db.execute(sql`ANALYZE entities`);
  await f.db.execute(sql`ANALYZE contacts`);
  const recorded = recordQueries();
  const repos = new ActorRepositories(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const page = await repos.contacts.listContacts({ search: "PERSON 432", limit: 50 });
  // Case-insensitive, as before; "Person 4320" and up do not exist.
  expect(page.map(({ contact }) => contact.displayName)).toEqual(["Person 432"]);
  const statement = pageStatement(recorded, "contacts");
  const plan = await explainAnalyze(statement.query, statement.parameters);
  // SAFETY: EXPLAIN (FORMAT JSON) names the index of every index scan node in "Index Name".
  expect(
    planNodes(plan).some(
      (node) =>
        node["Node Type"] === "Bitmap Index Scan" &&
        (node as { "Index Name"?: string })["Index Name"] === "entities_title_trgm_idx",
    ),
  ).toBe(true);
  // Before: ILIKE on title scanned every entity, 51,003 rows here.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(100);
});
