import { crmBoardLimit } from "@substrate/contracts/crm/input";

import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

/** Inserts deals owned by Alice. Shared ones get a view grant for Bob. */
async function deals(count: number, stageId: string, outcome: "open" | "won", shared: boolean) {
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'deal', id, 'Deal ' || n FROM (
        SELECT gen_random_uuid() AS id, n FROM generate_series(1, ${count}::int) n
      ) ids RETURNING entity_id
    ), owned AS (
      INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
      SELECT ${f.orgA}, entity_id, ${f.alice}::uuid, 'owner' FROM made
    ), viewed AS (
      INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
      SELECT ${f.orgA}, entity_id, ${f.bob}::uuid, 'view' FROM made WHERE ${shared}
    )
    INSERT INTO crm_deals (entity_id, organization_id, entity_type, stage_id, outcome, closed_at, amount, currency)
    SELECT entity_id, ${f.orgA}, 'deal', ${stageId}::uuid, ${outcome},
      CASE WHEN ${outcome} = 'open' THEN NULL ELSE now() END, 10, 'USD' FROM made`);
}

test("the pipeline board reads all open deals it may show in one statement", async () => {
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  await deals(250, stage!.id, "open", true);
  await deals(20, stage!.id, "won", true);
  await deals(30, stage!.id, "open", false);
  const bob = f.forActor(f.bob);
  const board = await measureDatabaseWork(() => bob.crm.boardDeals());
  // Bob sees his 250 shared open deals: not the won ones, not Alice's private ones.
  expect(board.result.deals).toHaveLength(250);
  expect(board.result.truncated).toBe(false);
  expect(Object.keys(board.result.deals[0]!).toSorted()).toEqual(
    ["amount", "currency", "entityId", "stageId", "title"].toSorted(),
  );
  // App check and one read. Before: 3 requests of 100, each with an app check, a page read and
  // a company check: 9 statements and 3 round trips.
  expect(board.statements).toBe(2);
  expect((await bob.crm.boardDeals({ search: "deal 12" })).deals.length).toBeGreaterThan(0);
});

test("the board says when it is cut at its limit", async () => {
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  await deals(crmBoardLimit + 1, stage!.id, "open", false);
  const board = await f.forActor(f.alice).crm.boardDeals();
  expect(board.deals).toHaveLength(crmBoardLimit);
  expect(board.truncated).toBe(true);
});
