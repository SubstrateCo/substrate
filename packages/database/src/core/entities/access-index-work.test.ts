import { queryTasks } from "../../features/tasks/queries/queries";
import { workspaceTasks } from "../../features/tasks/tasks.schema";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { RepositoryContext } from "../repository-context";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("a typed access check from the actor's grants finds each container without reading its records", async () => {
  const alice = f.forActor(f.alice);
  const big = await alice.projects.create({ name: "Big" });
  const small = await alice.projects.create({ name: "Small" });
  await f.forActor(f.bob).projects.create({ name: "Bob's" });
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT gen_random_uuid(), ${f.orgA}, 'task',
        CASE WHEN n % 10 = 0 THEN ${small.entityId}::uuid ELSE ${big.entityId}::uuid END, 'T' || n
      FROM generate_series(1, 20000) n RETURNING entity_id, access_entity_id)
    INSERT INTO ${workspaceTasks(f.orgA)} (organization_id, entity_id, project_entity_id)
    SELECT ${f.orgA}, entity_id, access_entity_id FROM made`);
  await f.db.execute(sql`ANALYZE entities, ${workspaceTasks(f.orgA)}, entity_grants`);

  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  await queryTasks(ctx, { limit: 51 });

  // The first statement reads Alice's readable active projects.
  const projects = await f.db.$client.unsafe<{ entity_id: string }[]>(
    recorded.queries[0]!,
    // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
    recorded.parameters[0] as never[],
  );
  expect(projects.map((row) => row.entity_id).sort()).toEqual(
    [big.entityId, small.entityId].sort(),
  );
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  // Before entity_type joined entities_organization_access_idx, each granted project read all of
  // its tasks to find itself: 20,000 entity rows. After: the projects only.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(100);
}, 60_000);
