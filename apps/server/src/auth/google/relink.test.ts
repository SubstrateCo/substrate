import { googleCalendarScope } from "@substrate/contracts/calendar";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import { calendars } from "@substrate/database/schema";

import { connectCalendar } from "../../../../../packages/database/src/testing/calendar";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import type { CommittedPublisher } from "../../shared/committed";
import { createAuthPublisher } from "../realtime/publisher";
import { createAuth } from "../server";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

const f = setupDatabase();

test("linking a Google account again resumes its stopped calendars and starts a sync", async () => {
  const hints: RealtimeHint[] = [];
  const publish: CommittedPublisher = async (committed) => {
    hints.push(...committed.hints);
    return committed.result;
  };
  const noMail = () => Effect.die(new Error("Unexpected email"));
  let syncs = 0;
  const auth = createAuth({
    blockedEmailDomains: [],
    rateLimiter: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    analytics: { identifyUser: () => {}, identifyOrganization: () => {} },
    db: f.db,
    mail: {
      resetPassword: noMail,
      passwordChanged: noMail,
      verifyEmail: noMail,
      organizationInvitation: noMail,
      sharingInvitation: noMail,
    },
    publish,
    realtime: createAuthPublisher(f.db, publish),
    calendarSync: { trigger: () => syncs++ },
    organizationPurge: { purge: () => Promise.reject(new Error("Unexpected purge")) },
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
