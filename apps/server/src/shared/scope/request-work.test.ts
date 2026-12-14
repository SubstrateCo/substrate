import { AccessDeniedError, createRepositories } from "@substrate/database";

import { measureDatabaseWork } from "../../../../../packages/database/src/measurement";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { cacheSessions } from "../../auth/session-cache";
import { sessionFixture } from "../../auth/test-support";
import { createScopes, type ScopeEnv } from "./scope";
import type { UserScope } from "./types";
import { expect, mock, test } from "bun:test";
import { Hono } from "hono";

const f = setupDatabase();
const cookie = { cookie: "better-auth.session_token=test-token.signature" };

/** The production scopes over the test database, with the session read counted, not stored. */
function scopes(userId: string, organizationId = f.orgA) {
  const session = sessionFixture({ organizationId });
  session.user.id = userId;
  session.session.userId = userId;
  session.session.token = "test-token";
  session.session.expiresAt = new Date(Date.now() + 60 * 60_000);
  const getSession = mock(async () => structuredClone(session));
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000 },
  );
  return {
    getSession,
    scopes: createScopes({
      rateLimiter: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
      api: sessions.api,
      repositories: createRepositories(f.db, { workspaceCacheMs: 30_000 }),
    }),
  };
}

test("a workspace request reads its workspace once, then nothing before the handler while cached", async () => {
  await f.verifyEmails();
  const { scopes: s, getSession } = scopes("alice");
  const app = new Hono<ScopeEnv>().get("/", s.workspace(), (c) =>
    c.json({ organizationId: c.var.scope.organizationId }),
  );
  const cold = await measureDatabaseWork(async () => app.request("/", { headers: cookie }));
  const warm = await measureDatabaseWork(async () => app.request("/", { headers: cookie }));
  expect(await cold.result.json()).toEqual({ organizationId: f.orgA });
  expect(await warm.result.json()).toEqual({ organizationId: f.orgA });
  expect(cold.statements).toBe(1);
  expect(warm.statements).toBe(0);
  expect(getSession).toHaveBeenCalledTimes(1);
});

test("an account request trusts the session's verified email and reads nothing before the handler", async () => {
  await f.verifyEmails();
  const { scopes: s } = scopes("alice");
  const app = new Hono<ScopeEnv<UserScope>>().get("/", s.user(), (c) =>
    c.json({ userId: c.var.scope.userId }),
  );
  const request = await measureDatabaseWork(async () => app.request("/", { headers: cookie }));
  expect(await request.result.json()).toEqual({ userId: "alice" });
  expect(request.statements).toBe(0);
});

test("an account write still checks the verified owner inside its transaction", async () => {
  const { scopes: s } = scopes("alice");
  const app = new Hono<ScopeEnv<UserScope>>().post("/", s.user(), async (c) => {
    try {
      await c.var.scope.owner.push.remove("https://push.example.test/endpoint");
      return c.json({ removed: true });
    } catch (error) {
      return c.json({ denied: error instanceof AccessDeniedError });
    }
  });
  // The fixture's email is unverified in the database while the session says verified.
  const response = await app.request("/", { method: "POST", headers: cookie });
  expect(await response.json()).toEqual({ denied: true });
});
