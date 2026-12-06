import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { deleteNotificationsOfDeletedEntities } from "./retention";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("the deleted-record prune reads the deleted records, not every record", async () => {
  // 40,000 live records and 100 deleted ones, each with one notification for Alice.
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title,
        deleted_at)
      SELECT id, ${f.orgA}, 'contact', id, 'c',
        CASE WHEN n % 400 = 0 THEN now() END
      FROM (SELECT gen_random_uuid() id, n FROM generate_series(1, 40_000) n) s
      RETURNING entity_id)
    INSERT INTO notifications (organization_id, recipient_actor_entity_id, kind, event_key,
      entity_id)
    SELECT ${f.orgA}, ${f.alice}::uuid, 'record', 'k:' || entity_id, entity_id FROM made`);
  for (const table of ["entities", "notifications"])
    await f.db.execute(sql`ANALYZE ${sql.identifier(table)}`);

  const recorded = recordQueries();
  const deleted = await deleteNotificationsOfDeletedEntities(recorded.db, 500);

  expect(deleted).toBe(100);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  // Before the partial index the prune scanned every record: 40,003 entity rows (534 buffers).
  // The plan now runs after the delete, so it reads only the 100 deleted records.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(500);
}, 60_000);
