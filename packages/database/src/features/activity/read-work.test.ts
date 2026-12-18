import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited } from "../../testing/plans";
import { pageStatement, recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { contactApplicationRepository } from "../contacts/repository";
import { projectRepository } from "../projects/repository";
import { taskRepository } from "../tasks/repository";
import { listActivity, recordActivities } from "./activity";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

/** Replays the recorded page SELECT: the events it visits, its sorts and its result bytes. */
async function pageWork(recorded: ReturnType<typeof recordQueries>) {
  const statement = pageStatement(recorded, "entity_activity");
  const root = await explainAnalyze(statement.query, statement.parameters);
  // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
  const parameters = statement.parameters as never[];
  const raw = await f.db.$client.unsafe(statement.query, parameters).values();
  return {
    // Events that scans of entity_activity return or filter out.
    rows: rowsVisited(root, (node) => node["Relation Name"] === "entity_activity"),
    // The most rows that one sort orders; a full sort orders every event of the record.
    sorted: Math.max(
      0,
      ...planNodes(root)
        .filter((node) => node["Node Type"] === "Sort")
        .map((node) => node["Actual Rows"] * node["Actual Loops"]),
    ),
    // A JSON size of the logical result, not PostgreSQL protocol bytes.
    bytes: Buffer.byteLength(JSON.stringify(raw)),
  };
}

test("an activity page reads its page from the index and leaves stored values out", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const target = await contactApplicationRepository(ctx).createContact({ displayName: "Buyer" });
  const stored = { before: { notes: "a".repeat(2000) }, after: { notes: "b".repeat(2000) } };
  const work = [];
  let inserted = 0;
  for (const events of [200, 2000] as const) {
    // One event a second, newest last; a few share a millisecond to keep ties in the page.
    await f.db.execute(sql`INSERT INTO entity_activity
        (organization_id, entity_id, entity_type, actor_entity_id, action, changes, created_at)
      SELECT ${f.orgA}, ${target.entityId}::uuid, 'contact', ${f.alice}::uuid, 'updated',
        ${JSON.stringify(stored)}::jsonb,
        '2026-01-01T00:00:00Z'::timestamptz + (n / 3) * interval '1 second' + (n % 3) * interval '1 microsecond'
      FROM generate_series(${inserted + 1}::int, ${events}::int) n`);
    inserted = events;
    await f.db.execute(sql`ANALYZE entity_activity`);
    const recorded = recordQueries();
    const reader = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const measured = await measureDatabaseWork(() =>
      listActivity(reader, target.entityId, { limit: 50 }),
    );
    expect(measured.result.items).toHaveLength(50);
    expect(measured.result.items.every((item) => item.changes === null)).toBe(true);
    // An access check and the page.
    expect(measured.statements).toBeLessThanOrEqual(2);
    await readBaseline(
      `activity, 50 of ${events} updates`,
      () => listActivity(ctx, target.entityId, { limit: 50 }),
      measured.result,
    );
    work.push(await pageWork(recorded));
  }
  // The page stops after 51 events: 1,800 more events add no rows, and only the page is sorted.
  expect(work[0]!.rows).toBeLessThanOrEqual(51);
  expect(work[1]!.rows).toBeLessThanOrEqual(51);
  expect(work.map((page) => page.sorted <= 51)).toEqual([true, true]);
  // 51 rows without the 4 KB of stored values each.
  expect(work[1]!.bytes).toBeLessThan(51 * 1000);

  // History tools still read the stored values. The newest event is the contact's creation.
  const history = await listActivity(ctx, target.entityId, { limit: 2, changes: true });
  expect(history.items.map((item) => item.changes)).toEqual([null, stored]);
});

test("recordActivities reuses returned accessEntityId instead of running workChangeHints", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const project = await projectRepository(ctx).create({ name: "Launch" });
  const task = await taskRepository(ctx).create({
    projectEntityId: project.entityId,
    title: "Ship",
  });
  const recorded = recordQueries();
  const writer = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  await recordActivities(
    writer,
    [{ entityId: task.entityId, action: "updated", changedFields: ["title"] }],
    [{ entityId: task.entityId, entityType: "task" }],
  );
  // Before reusing written[].accessEntityId, omitting checked.accessEntityId ran a second SELECT
  // in workChangeHints to resolve the task's project container.
  expect(recorded.queries).toHaveLength(1);
});
