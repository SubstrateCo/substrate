import { workspaceContacts } from "../../core/contacts/workspace";
import { ActorRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { pageStatement, recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const baseline = process.env.DATABASE_BASELINES === "1";

test(
  "contact search bounds entity scans despite unrelated tasks",
  async () => {
    const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
    const { contacts } = workspaceContacts(f.orgA);
    await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'contact', id, 'Person ' || n FROM (
        SELECT gen_random_uuid() AS id, n FROM generate_series(1, 1000) n
      ) ids RETURNING entity_id
    )
    INSERT INTO ${contacts} (entity_id, organization_id) SELECT entity_id, ${f.orgA} FROM made`);
    // Every record keeps its title in entities, so the search must not read the other records.
    await f.db
      .execute(sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
    SELECT gen_random_uuid(), ${f.orgA}, 'task', ${project.entityId}::uuid, 'Task ' || n
    FROM generate_series(1, ${baseline ? 50_000 : 5_000}::int) n`);
    // Flush pending trigram index entries before measuring the plan after the bulk insert.
    await f.db.execute(sql`VACUUM (ANALYZE) entities`);
    await f.db.execute(sql`ANALYZE ${contacts}`);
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
    const reader = f.forActor(f.alice).contacts;
    await readBaseline(
      "contact search, 1000 contacts + 50000 tasks",
      () => reader.listContacts({ search: "PERSON 432", limit: 50 }),
      page,
    );
    // The original ILIKE on title scanned every entity.
    expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(100);
  },
  baseline ? 120_000 : undefined,
);
