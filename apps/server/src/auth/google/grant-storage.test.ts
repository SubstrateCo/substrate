import { googleProductScopes } from "@substrate/contracts/integrations/google";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import type { CommittedPublisher } from "../../shared/committed";
import { createAuthPublisher } from "../realtime/publisher";
import { createAuth } from "../server";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";

const f = setupDatabase();

test("an unsupported Google grant cannot create or overwrite a server account, even alongside calendar access", async () => {
  const publish: CommittedPublisher = async (c) => c.result;
  const noMail = () => Effect.die(new Error("Unexpected email"));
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
    calendarSync: { trigger: () => {} },
    organizationPurge: { purge: () => Promise.reject(new Error("Unexpected purge")) },
  });
  const { internalAdapter: accounts } = await auth.$context;
  const base = {
    userId: "alice",
    providerId: "google",
    accountId: "test-google-subject",
    scope: `openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/userinfo.profile,${googleProductScopes.calendar[0]}`,
  };
  const unsupported = {
    scope: `${base.scope},https://www.googleapis.com/auth/gmail.readonly`,
    refreshToken: "synthetic-unexpected-mail-token",
  };
  await rejects(accounts.createAccount({ ...base, ...unsupported }), /unsupported permissions/);
  await rejects(
    accounts.createAccount({
      ...base,
      scope: `${base.scope},https://www.googleapis.com/auth/gmail.modify`,
    }),
    /unsupported permissions/,
  );
  expect(await accounts.findAccounts("alice")).toHaveLength(0);
  const calendar = await accounts.createAccount({
    ...base,
    refreshToken: "synthetic-calendar-token",
  });
  await rejects(
    accounts.updateAccount(calendar.id, { providerId: "google", ...unsupported }),
    /unsupported permissions/,
  );
  expect(await accounts.findAccounts("alice")).toMatchObject([
    { id: calendar.id, scope: base.scope, refreshToken: "synthetic-calendar-token" },
  ]);
});
