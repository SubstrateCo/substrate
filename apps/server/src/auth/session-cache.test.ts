import { realtimeKeys } from "@substrate/contracts/realtime";

import { changesWorkspace } from "../shared/workspace-changes";
import { cacheSessions } from "./session-cache";
import { sessionFixture } from "./test-support";
import { expect, mock, test } from "bun:test";

const query = { disableRefresh: true } as const;
const headers = (cookie = "better-auth.session_token=test-token.signature") =>
  new Headers({ cookie });

test("operator session reads bypass a warmed cache and observe revocation immediately", async () => {
  let revoked = false;
  const getSession = mock(async () => (revoked ? null : sessionFixture()));
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000, now: () => Date.parse("2026-01-01T00:00:00Z") },
  );
  const first = await sessions.api.getSession({ headers: headers(), query });
  expect(first).not.toBeNull();
  expect(await sessions.api.getSession({ headers: headers(), query })).toBe(first);
  expect(getSession).toHaveBeenCalledTimes(1);
  revoked = true;
  expect(
    await sessions.api.getSession({
      headers: headers(),
      query: { disableRefresh: true, disableCookieCache: true },
    }),
  ).toBeNull();
  expect(getSession).toHaveBeenCalledTimes(2);
});

function setup(session = sessionFixture(), maxEntries?: number) {
  let now = Date.parse("2026-01-01T00:00:00Z");
  const getSession = mock(async () => structuredClone(session));
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000, now: () => now, maxEntries },
  );
  const read = (cookie?: string) => sessions.api.getSession({ headers: headers(cookie), query });
  return { sessions, getSession, read, advance: (ms: number) => (now += ms) };
}

test("a burst of requests with one session cookie reads the session once", async () => {
  const { getSession, read } = setup();
  const [first, second] = await Promise.all([read(), read()]);
  expect(await read()).toBe(first);
  expect(second).toBe(first);
  expect(getSession).toHaveBeenCalledTimes(1);
});

test("an old cookie snapshot cannot refill the switched workspace's session cache", async () => {
  const token = "better-auth.session_token=test-token.signature";
  const oldCookie = `${token}; better-auth.session_data=old-workspace`;
  const newCookie = `${token}; better-auth.session_data=new-workspace`;
  const getSession = mock(async ({ headers }: { headers: Headers }) => {
    const session = sessionFixture();
    session.session.activeOrganizationId = headers.get("cookie")?.includes("new-workspace")
      ? "new-workspace"
      : "old-workspace";
    return session;
  });
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000, now: () => Date.parse("2026-01-01T00:00:00Z") },
  );
  const read = (cookie: string) => sessions.api.getSession({ headers: headers(cookie), query });
  await read(oldCookie);
  sessions.forget({ userId: "user-1" });
  await read(oldCookie);
  const [first, second] = await Promise.all([read(newCookie), read(newCookie)]);
  expect(first?.session.activeOrganizationId).toBe("new-workspace");
  expect(second).toBe(first);
  expect(await read(newCookie)).toBe(first);
  expect(getSession).toHaveBeenCalledTimes(3);
});

test.each([{ userId: "other-user" }, { organizationId: "other-organization" }])(
  "filtered invalidation drops unresolved sessions even for an unrelated filter: %j",
  async (filter) => {
    const pending = Promise.withResolvers<ReturnType<typeof sessionFixture>>();
    const replacement = sessionFixture();
    replacement.session.activeOrganizationId = "new-workspace";
    let lookups = 0;
    const getSession = mock(() => {
      lookups += 1;
      return lookups === 1 ? pending.promise : Promise.resolve(replacement);
    });
    const sessions = cacheSessions(
      { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
      { ttlMs: 60_000, now: () => Date.parse("2026-01-01T00:00:00Z") },
    );
    const read = () => sessions.api.getSession({ headers: headers(), query });
    const stale = read();
    sessions.forget(filter);
    expect(await read()).toBe(replacement);
    pending.resolve(sessionFixture());
    expect((await stale)?.session.activeOrganizationId).toBe("organization-1");
    expect(await read()).toBe(replacement);
    expect(getSession).toHaveBeenCalledTimes(2);
  },
);

test("a cached session is read again after the cache time or the session's expiry", async () => {
  const { getSession, read, advance } = setup();
  const first = await read();
  advance(59_999);
  expect(await read()).toBe(first);
  advance(1);
  expect(await read()).not.toBe(first);
  expect(getSession).toHaveBeenCalledTimes(2);

  const expiring = sessionFixture();
  expiring.session.expiresAt = new Date("2026-01-01T00:00:10Z");
  const soon = setup(expiring);
  const kept = await soon.read();
  soon.advance(9_999);
  expect(await soon.read()).toBe(kept);
  soon.advance(1);
  expect(await soon.read()).not.toBe(kept);
  expect(soon.getSession).toHaveBeenCalledTimes(2);
});

test("a sign-out or access hint ends the user's cached session at once; other hints keep it", async () => {
  let signedIn = true;
  const getSession = mock(async () => (signedIn ? sessionFixture() : null));
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000, now: () => Date.parse("2026-01-01T00:00:00Z") },
  );
  const read = () => sessions.api.getSession({ headers: headers(), query });
  const forget = (filter?: { userId?: string; organizationId?: string }) => sessions.forget(filter);
  expect(await read()).toEqual(sessionFixture());
  signedIn = false;
  changesWorkspace([{ domain: "session", audience: realtimeKeys.user("other") }], forget);
  expect(await read()).toEqual(sessionFixture());
  changesWorkspace([{ domain: "session", audience: realtimeKeys.user("user-1") }], forget);
  expect(await read()).toBeNull();
  signedIn = true;
  await read();
  signedIn = false;
  changesWorkspace([{ domain: "access", audience: realtimeKeys.user("user-1") }], forget);
  expect(await read()).toBeNull();
  signedIn = true;
  await read();
  signedIn = false;
  forget();
  expect(await read()).toBeNull();
  expect(getSession).toHaveBeenCalledTimes(6);
});

test("access and profile hints that do not name the person keep every cached session", async () => {
  const getSession = mock(async () => sessionFixture());
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000, now: () => Date.parse("2026-01-01T00:00:00Z") },
  );
  const read = () => sessions.api.getSession({ headers: headers(), query });
  const forget = mock((filter?: { userId?: string; organizationId?: string }) =>
    sessions.forget(filter),
  );
  await read();
  const changed = changesWorkspace(
    [
      { domain: "access", audience: realtimeKeys.organization("organization-1") },
      { domain: "access", audience: realtimeKeys.actor("organization-1", "actor-1") },
      { domain: "access", audience: realtimeKeys.entity("organization-1", "project-1") },
      { domain: "tasks", audience: realtimeKeys.organization("organization-1") },
      { domain: "profile", audience: realtimeKeys.organization("organization-1") },
      { domain: "profile", audience: realtimeKeys.conversation("conversation-1") },
      {
        domain: "organization",
        scope: "invitations",
        audience: realtimeKeys.actor("organization-1", "admin-1"),
      },
      { domain: "organization", scope: "invitations", audience: realtimeKeys.user("user-1") },
    ],
    forget,
  );
  await read();
  expect(changed).toBe(false);
  expect(forget).not.toHaveBeenCalled();
  expect(getSession).toHaveBeenCalledTimes(1);
  changesWorkspace(
    [
      { domain: "access", audience: realtimeKeys.user("user-1") },
      { domain: "profile", audience: realtimeKeys.user("user-1") },
      { domain: "organization", audience: realtimeKeys.organization("organization-1") },
    ],
    forget,
  );
  expect(forget.mock.calls).toEqual([
    [{ userId: "user-1" }],
    [{ userId: "user-1" }],
    [{ organizationId: "organization-1" }],
  ]);
});

test("an expired session is read again instead of being served from the cache", async () => {
  const expired = sessionFixture();
  expired.session.expiresAt = new Date(Date.now() - 2 * 24 * 60 * 60_000);
  const getSession = mock(async () => structuredClone(expired));
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000 },
  );
  const read = () => sessions.api.getSession({ headers: headers(), query });
  const first = await read();
  expect(await read()).not.toBe(first);
  expect(getSession).toHaveBeenCalledTimes(2);
});

test("a missing, failed or mismatched session is never kept", async () => {
  const signedOut = mock(async () => null);
  const missing = cacheSessions(
    { getSession: signedOut, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000 },
  );
  await missing.api.getSession({ headers: headers(), query });
  expect(await missing.api.getSession({ headers: headers(), query })).toBeNull();
  expect(signedOut).toHaveBeenCalledTimes(2);

  let fail = true;
  const flaky = mock(async () => {
    if (fail) throw new Error("Database unavailable");
    return sessionFixture();
  });
  const failing = cacheSessions(
    { getSession: flaky, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000 },
  );
  const outcome = await failing.api.getSession({ headers: headers(), query }).then(
    () => "read",
    () => "failed",
  );
  expect(outcome).toBe("failed");
  fail = false;
  expect(await failing.api.getSession({ headers: headers(), query })).toEqual(sessionFixture());
  expect(flaky).toHaveBeenCalledTimes(2);

  const { getSession, read } = setup();
  const mismatched = [
    await read("better-auth.session_token=other-token.signature"),
    await read("better-auth.session_token=other-token.signature"),
  ];
  expect(mismatched).toEqual([sessionFixture(), sessionFixture()]);
  expect(getSession).toHaveBeenCalledTimes(2);
  const cookieless = [await read("unrelated=1"), await read("unrelated=1")];
  expect(cookieless).toEqual([sessionFixture(), sessionFixture()]);
  expect(getSession).toHaveBeenCalledTimes(4);
});

test("the cache lifetime includes time spent waiting for the session", async () => {
  const { read, advance } = setup();
  const pending = read();
  advance(60_000);
  const fresh = read();
  expect(await fresh).not.toBe(await pending);
  expect(await read()).toBe(await fresh);
});

test("zero capacity reflects workspace changes immediately for the same cookie", async () => {
  const session = sessionFixture();
  const { read, getSession } = setup(session, 0);
  expect((await read())?.session.activeOrganizationId).toBe("organization-1");
  session.session.activeOrganizationId = "new-workspace";
  expect((await read())?.session.activeOrganizationId).toBe("new-workspace");
  expect(getSession).toHaveBeenCalledTimes(2);
});

test("a cookie change at capacity replaces only that signed cookie's entry", async () => {
  const { read } = setup(sessionFixture(), 2);
  const first = await read();
  const cookie = "better-auth.session_token=test-token.second-signature";
  const previous = await read(cookie);
  const changed = await read(`${cookie}; better-auth.session_data=new-workspace`);
  expect(changed).not.toBe(previous);
  expect(await read()).toBe(first);
});

test("session cache evicts oldest live entries when reaching maxEntries", async () => {
  const getSession = mock(async ({ headers: h }: { headers: Headers }) => {
    const cookie = h.get("cookie") ?? "";
    const token = cookie.split("=")[1]!.split(".")[0]!;
    return {
      ...sessionFixture(),
      session: { ...sessionFixture().session, token },
    };
  });
  const sessions = cacheSessions(
    { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    { ttlMs: 60_000, now: () => Date.parse("2026-01-01T00:00:00Z"), maxEntries: 2 },
  );
  const read = (token: string) =>
    sessions.api.getSession({
      headers: new Headers({ cookie: `better-auth.session_token=${token}.sig` }),
      query,
    });
  expect((await read("t1"))?.session.token).toBe("t1");
  expect((await read("t2"))?.session.token).toBe("t2");
  expect((await read("t3"))?.session.token).toBe("t3");
  expect(getSession).toHaveBeenCalledTimes(3);
  // t2 and t3 remain cached; t1 was evicted.
  expect((await read("t2"))?.session.token).toBe("t2");
  expect((await read("t3"))?.session.token).toBe("t3");
  expect(getSession).toHaveBeenCalledTimes(3);
  expect((await read("t1"))?.session.token).toBe("t1");
  expect(getSession).toHaveBeenCalledTimes(4);
});
