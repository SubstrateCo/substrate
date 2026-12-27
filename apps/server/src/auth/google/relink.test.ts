import { googleCalendarScope } from "@substrate/contracts/calendar";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import { calendars } from "@substrate/database/schema";

import { connectCalendar } from "../../../../../packages/database/src/testing/calendar";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import type { CommittedPublisher } from "../../shared/committed";
import { testAuth } from "../test-auth";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("linking a Google account again resumes its stopped calendars and starts a sync", async () => {
  const hints: RealtimeHint[] = [];
  const publish: CommittedPublisher = async (committed) => {
    hints.push(...committed.hints);
    return committed.result;
  };
  let syncs = 0;
  const auth = testAuth(f.db, {
    publish,
    calendarSync: { trigger: () => syncs++ },
  });
  const { calendar, credentialAccountId } = await connectCalendar(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  });
  await f.db
    .update(calendars)
    .set({ syncStatus: "reauth_required", nextSyncAt: null })
    .where(eq(calendars.entityId, calendar.entityId));
  const { internalAdapter: accounts } = await auth.$context;

  // Better Auth updates the existing account row when the owner links it again.
  await accounts.updateAccount(credentialAccountId, {
    providerId: "google",
    scope: `openid,email,${googleCalendarScope}`,
    refreshToken: "synthetic-new-token",
  });

  const [row] = await f.db
    .select()
    .from(calendars)
    .where(eq(calendars.entityId, calendar.entityId));
  expect(row).toMatchObject({ syncStatus: "pending" });
  expect(syncs).toBe(1);
  expect(hints).toContainEqual(expect.objectContaining({ entityId: calendar.entityId }));

  // Nothing left to resume: an ordinary token refresh starts no extra sync.
  await accounts.updateAccount(credentialAccountId, { accessToken: "synthetic-access-token" });
  expect(syncs).toBe(1);
});
