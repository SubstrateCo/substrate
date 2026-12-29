import type { Database } from "@substrate/database/trusted";

import { allowRateLimiter } from "../shared/rate-limit/test-support";
import { createAuthPublisher } from "./realtime/publisher";
import { createAuth } from "./server";
import { Effect } from "effect";

export function testAuth(
  db: Database,
  overrides: Partial<Omit<Parameters<typeof createAuth>[0], "db">> = {},
) {
  const publish = overrides.publish ?? (async <T>(committed: { result: T }) => committed.result);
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
    invalidateDevice: () => {},
    calendarSync: { trigger: () => {} },
    ...overrides,
  });
}
