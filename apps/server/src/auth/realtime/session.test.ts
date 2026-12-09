import { testReceiver } from "../../v1/realtime/test-support";
import { createRealtimeAuthenticator } from "./session";
import { expect, test } from "bun:test";

const expiresAt = new Date("2026-01-02T00:00:00Z");
const sessionExpiresAt = expiresAt.getTime();

test("requires a verified session and exact workspace scope, with account-only access outside it", async () => {
  let current: {
    user: { id: string; emailVerified: boolean };
    session: { activeOrganizationId: string | null; expiresAt: Date };
  } | null = {
    user: { id: "user", emailVerified: true },
    session: { activeOrganizationId: "org", expiresAt },
  };
  const queries: unknown[] = [];
  const authenticate = createRealtimeAuthenticator(
    {
      async getSession({ headers, query }) {
        queries.push(query);
        if (headers.get("cookie") !== "session") throw new Error("Fresh session lookup required");
        return current;
      },
    },
    async (identity) =>
      testReceiver({ ...identity, actorId: identity.organizationId ? "actor" : null }),
  );
  const headers = new Headers({ cookie: "session" });
  // The hub checks the session again when it expires.
  expect(await authenticate(headers, "org")).toEqual({
    ...testReceiver({ userId: "user", organizationId: "org", actorId: "actor" }),
    sessionExpiresAt,
  });
  expect(await authenticate(headers, null)).toEqual({
    ...testReceiver({ userId: "user", organizationId: null, actorId: null }),
    sessionExpiresAt,
  });
  expect(await authenticate(headers, "other")).toBeNull();
  current.user.emailVerified = false;
  expect(await authenticate(headers, "org")).toBeNull();
  expect(await authenticate(headers, null)).toBeNull();
  current = null;
  expect(await authenticate(headers, "org")).toBeNull();
  expect(await authenticate(headers, null)).toBeNull();
  expect(queries).toEqual(
    Array.from({ length: 7 }, () => ({ disableCookieCache: true, disableRefresh: true })),
  );
});

test("connect permission uses the database receiver resolver and supports account scope", async () => {
  let organizationId: string | null = "org";
  let allowed = false;
  const identities: unknown[] = [];
  const authenticate = createRealtimeAuthenticator(
    {
      getSession: async () => ({
        user: { id: "user", emailVerified: true },
        session: { activeOrganizationId: organizationId, expiresAt },
      }),
    },
    async (identity) => {
      identities.push(identity);
      return allowed
        ? testReceiver({ ...identity, actorId: identity.organizationId && "actor" })
        : null;
    },
  );
  expect(await authenticate(new Headers(), "org")).toBeNull();
  allowed = true;
  expect(await authenticate(new Headers(), "org")).toEqual({
    ...testReceiver({ userId: "user", organizationId: "org", actorId: "actor" }),
    sessionExpiresAt,
  });
  organizationId = null;
  expect(await authenticate(new Headers(), null)).toEqual({
    ...testReceiver({ userId: "user", organizationId: null, actorId: null }),
    sessionExpiresAt,
  });
  expect(identities).toEqual([
    { userId: "user", organizationId: "org" },
    { userId: "user", organizationId: "org" },
    { userId: "user", organizationId: null },
  ]);
});
