import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { deleteNotificationsOfDeletedEntities } from "./retention";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("the deleted-record prune reads the deleted records, not every record", async () => {
  // Keep the 400:1 total/deleted ratio without paying for 40,000 indexed fixture writes.
  // A full scan still exceeds the work budget by two orders of magnitude.
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title,
        deleted_at)
      SELECT id, ${f.orgA}, 'contact', id, 'c',
        CASE WHEN n % 400 = 0 THEN now() END
      FROM (SELECT gen_random_uuid() id, n FROM generate_series(1, 4_000) n) s
      RETURNING entity_id)
    INSERT INTO notifications (organization_id, recipient_actor_entity_id, kind, event_key,
      entity_id, group_key)
    SELECT ${f.orgA}, ${f.alice}::uuid, 'record', 'k:' || entity_id, entity_id,
      'entity:' || entity_id::text FROM made`);
  for (const table of ["entities", "notifications"])
    await f.db.execute(sql`ANALYZE ${sql.identifier(table)}`);

  const recorded = recordQueries();
  const rollback = new Error("Restore the fixture before measuring the prune");
  expect(
    await rejection(
      recorded.db.transaction(async (tx) => {
        expect(await deleteNotificationsOfDeletedEntities(tx, 500)).toBe(10);
        throw rollback;
      }),
    ),
  ).toBe(rollback);

  // EXPLAIN ANALYZE executes the same prune against the original, nonempty fixture.
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entities")).toBeLessThan(50);
}, 60_000);
