import {
  enableCalendar,
  insertCalendar,
  insertMeeting,
} from "../../../testing/calendar-completion";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { claimEndedMeetings } from "./completion";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const now = new Date("2026-11-12T00:00:00Z");

test("the ended-meeting poll does not read the meetings of calendars that record no interactions", async () => {
  await enableCalendar(f);
  const consenting = await insertCalendar(f);
  const quiet = await insertCalendar(f, { recordsInteractions: false });
  const later = await insertMeeting(f, consenting, { endsAt: new Date("2026-11-10T11:00:00Z") });
  const earlier = await insertMeeting(f, consenting, { endsAt: new Date("2026-11-10T09:00:00Z") });
  const visited: number[] = [];
  let inserted = 0;
  for (const events of [1000, 5000]) {
    // Ended meetings of a calendar whose owner did not consent: they stay unprocessed forever.
    await f.db.execute(sql`WITH made AS (
        INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
        SELECT gen_random_uuid(), ${f.orgA}, 'calendar_event', ${quiet}::uuid
        FROM generate_series(${inserted + 1}::int, ${events}::int)
        RETURNING entity_id)
      INSERT INTO calendar_events (entity_id, organization_id, entity_type, calendar_entity_id,
        provider_event_id, kind, status, starts_at, ends_at, sync_generation)
      SELECT entity_id, ${f.orgA}, 'calendar_event', ${quiet}::uuid, entity_id::text, 'default',
        'confirmed', '2026-03-01T09:00:00Z', '2026-03-01T10:00:00Z', 0
      FROM made`);
    inserted = events;
    await f.db.execute(sql`ANALYZE calendar_events`);
    const recorded = recordQueries();
    expect(await claimEndedMeetings(recorded.db, { limit: 50, now })).toEqual([
      { organizationId: f.orgA, eventEntityId: earlier },
      { organizationId: f.orgA, eventEntityId: later },
    ]);
    const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
    visited.push(rowsVisited(plan, (node) => node["Relation Name"] === "calendar_events"));
  }
  // 4,000 more of them add no rows.
  expect(visited[1]).toBe(visited[0]!);
});
