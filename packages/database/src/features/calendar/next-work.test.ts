import { calendars, organizationApps } from "../../schema";
import { connectCalendar } from "../../testing/calendar";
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
  const leased = new Date(now.getTime() + 120_000);
  await f.db
    .update(calendars)
    .set({ syncLeaseToken: crypto.randomUUID(), syncLeaseExpiresAt: leased });
  expect(await nextCalendarWorkAt(f.db, now)).toEqual(leased);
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
