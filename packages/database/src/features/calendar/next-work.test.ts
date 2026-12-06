import { calendars, organizationApps } from "../../schema";
import { connectCalendar } from "../../testing/calendar";
import { enableCalendar, insertCalendar, insertMeeting } from "../../testing/calendar-completion";
import { setupDatabase } from "../../testing/database/database";
import { nextCalendarWorkAt } from "./sync";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("calendar work is next due at the earliest claimable sync, after its lease", async () => {
  const now = new Date();
  expect(await nextCalendarWorkAt(f.db, now)).toBeNull();
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const due = new Date(now.getTime() + 60_000);
  await f.db.update(calendars).set({ nextSyncAt: due });
  expect(await nextCalendarWorkAt(f.db, now)).toEqual(due);
  // A sync another worker holds is due when its lease ends.
  const leased = new Date(now.getTime() + 120_000);
  await f.db
    .update(calendars)
    .set({ syncLeaseToken: crypto.randomUUID(), syncLeaseExpiresAt: leased });
  expect(await nextCalendarWorkAt(f.db, now)).toEqual(leased);
  // A calendar that the claim skips never makes work due, so the scheduler cannot spin on it.
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.organizationId, f.orgA));
  expect(await nextCalendarWorkAt(f.db, now)).toBeNull();
  await f.db.update(organizationApps).set({ enabled: true });
  await f.db
    .update(calendars)
    .set({ syncStatus: "paused" })
    .where(eq(calendars.entityId, calendar.entityId));
  expect(await nextCalendarWorkAt(f.db, now)).toBeNull();
});

test("calendar work is next due when a meeting of a consenting calendar ends", async () => {
  await enableCalendar(f);
  const now = new Date("2026-11-10T10:00:00Z");
  const consenting = await insertCalendar(f);
  const quiet = await insertCalendar(f, { recordsInteractions: false });
  await insertMeeting(f, quiet, { endsAt: new Date("2026-11-10T10:05:00Z") });
  await insertMeeting(f, consenting, { endsAt: new Date("2026-11-10T09:00:00Z") });
  await insertMeeting(f, consenting, { endsAt: new Date("2026-11-10T11:00:00Z") });
  await insertMeeting(f, consenting, { endsAt: new Date("2026-11-10T10:30:00Z") });
  expect(await nextCalendarWorkAt(f.db, now)).toEqual(new Date("2026-11-10T10:30:00Z"));
});
