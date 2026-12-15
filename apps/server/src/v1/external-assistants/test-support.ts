import type { Database } from "@substrate/database/trusted";

import { createAuthPublisher } from "../../auth/realtime/publisher";
import { createAuth } from "../../auth/server";
import type { CommittedPublisher } from "../../shared/committed";
import { allowRateLimiter } from "../../shared/rate-limit/test-support";
import { createExternalKeyIssuer } from "./keys";
import { Effect } from "effect";

/** An auth instance on the test database, with the real API-key plugin. It sends no mail. */
export function testAuth(db: Database) {
  const publish: CommittedPublisher = async (committed) => committed.result;
  const noMail = () => Effect.die(new Error("Unexpected email"));
  return createAuth({
    blockedEmailDomains: [],
    analytics: { identifyUser: () => {}, identifyOrganization: () => {} },
    rateLimiter: allowRateLimiter,
    organizationPurge: { purge: () => Promise.reject(new Error("Unexpected purge")) },
    db,
    mail: {
      resetPassword: noMail,
      passwordChanged: noMail,
      verifyEmail: noMail,
      organizationInvitation: noMail,
      sharingInvitation: noMail,
    },
    publish,
    realtime: createAuthPublisher(db, publish),
    calendarSync: { trigger: () => {} },
  });
}

/** Creates keys through the real plugin, as the server does. */
export const testKeyIssuer = (db: Database) => createExternalKeyIssuer(testAuth(db));
