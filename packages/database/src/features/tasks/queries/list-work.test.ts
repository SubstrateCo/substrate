import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { workspaceTasks } from "../tasks.schema";
import { queryTasks } from "./queries";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("a page of the cross-project task list reads its page from the index, whatever the workspace holds", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Big" });
  const hidden = await f.forActor(f.bob).projects.create({ name: "Hidden" });
  const pages = [];
  let made = 0;
  for (const total of [1000, 3000]) {
    // Half of the tasks are in a project Alice cannot open; one task a second, newest first.
    await f.db.execute(sql`WITH made AS (
        INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title, updated_at)
        SELECT gen_random_uuid(), ${f.orgA}, 'task',
          CASE WHEN n % 2 = 0 THEN ${project.entityId}::uuid ELSE ${hidden.entityId}::uuid END,
          'Bulk ' || n, '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 second'
        FROM generate_series(${made + 1}::int, ${total}::int) n RETURNING entity_id, access_entity_id)
      INSERT INTO ${workspaceTasks(f.orgA)} (organization_id, entity_id, project_entity_id)
      SELECT ${f.orgA}, entity_id, access_entity_id FROM made`);
    made = total;
    await f.db.execute(sql`ANALYZE entities, ${workspaceTasks(f.orgA)}`);
    const recorded = recordQueries();
    const ctx = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const page = await queryTasks(ctx, { limit: 51 });
    // Newest first, only Alice's project.
    expect(page).toHaveLength(51);
    expect(page.every((row) => row.task.projectEntityId === project.entityId)).toBe(true);
    const times = page.map((row) => row.updatedAt.getTime());
    expect(times).toEqual(times.toSorted((a, b) => b - a));
    const plan = await explainAnalyze(recorded.queries.at(-1)!, recorded.parameters.at(-1)!);
    pages.push(rowsVisited(plan, (node) => node["Relation Name"] === "entities"));
  }
  // Tripling the tasks adds no entity reads: the page walks the task index and stops after it.
  expect(pages[1]).toBe(pages[0]);
  expect(pages[0]).toBeLessThan(400);
}, 120_000);
