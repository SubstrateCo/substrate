import { AccessDeniedError } from "@substrate/database";

import { createApp } from "./app";
import { sessionFixture } from "./auth/test-support";
import { appFixture, createClientApp, createTestScopes, scopeFixture } from "./test-support";
import { expect, test } from "bun:test";

function fixture() {
  const lines: string[] = [];
  const deps = { ...appFixture(), securityLog: (line: string) => lines.push(line) };
  return { deps, lines, events: () => lines.map((line) => JSON.parse(line)) };
}

test("request IDs correlate early auth rejection without logging caller secrets", async () => {
  const { deps, lines, events } = fixture();
  deps.clientIpSource = "railway";
  const subjects: (readonly string[])[] = [];
  deps.rateLimiter = {
    consume: async (_, subject) => {
      subjects.push(subject);
      return { allowed: false, retryAfterSeconds: 10 };
    },
  };
  const response = await createApp(deps).request("/api/auth/sign-in/email?token=query-secret", {
    method: "POST",
    headers: {
      "X-Request-Id": "forged-id",
      "X-Real-IP": "2001:db8:abcd:1234::abcd",
      Authorization: "Bearer auth-secret",
      Cookie: "session=cookie-secret",
    },
    body: '{"password":"password-secret"}',
  });
  expect(response.status).toBe(429);
  expect(subjects).toEqual([["2001:db8:abcd:1234::"]]);
  const requestId = response.headers.get("X-Request-Id");
  expect(requestId).toBeTruthy();
  expect(requestId).not.toBe("forged-id");
  const records = events();
  expect(records).toContainEqual(
    expect.objectContaining({
      event: "http.request",
      requestId,
      status: 429,
      clientIp: "2001:db8:abcd:1234::abcd",
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({ event: "rate_limit.denied", requestId, outcome: "denied" }),
  );
  for (const secret of ["query-secret", "auth-secret", "cookie-secret", "password-secret"])
    expect(lines.join("\n")).not.toContain(secret);
});

test("masked access denials retain verified actor context without changing the public 404", async () => {
  const { deps, events } = fixture();
  const scope = scopeFixture();
  deps.scopes = createTestScopes({
    repositories: {
      forVerifiedOwner: () => ({
        ...scope.owner,
        attention: async () => {
          throw new AccessDeniedError();
        },
      }),
    },
  });
  const response = await createClientApp(deps).request("/api/v1/attention");
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  expect(events()).toContainEqual(
    expect.objectContaining({
      event: "access.denied",
      reason: "access_denied",
      userId: "user-1",
      organizationId: "org",
      requestId: response.headers.get("X-Request-Id"),
    }),
  );
});

test("unverified sessions are identifiable in denial evidence but never granted access", async () => {
  const { deps, events } = fixture();
  const session = sessionFixture({ emailVerified: false });
  session.user.id = "unverified";
  session.session.id = "session-row";
  session.session.token = "session-secret";
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => session,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
  });
  const response = await createClientApp(deps).request("/api/v1/attention");
  expect(response.status).toBe(403);
  expect(events()).toContainEqual(
    expect.objectContaining({
      event: "access.denied",
      reason: "EMAIL_NOT_VERIFIED",
      userId: "unverified",
      sessionId: "session-row",
    }),
  );
  expect(JSON.stringify(events())).not.toContain("session-secret");
});

test("mutation-origin denial has a controlled reason and no attacker origin in logs", async () => {
  const { deps, lines, events } = fixture();
  const response = await createClientApp(deps).request("/api/v1/organizations/apps", {
    method: "PATCH",
    headers: { Origin: "https://attacker-secret.example" },
  });
  expect(response.status).toBe(403);
  expect(events()).toContainEqual(
    expect.objectContaining({ event: "access.denied", reason: "invalid_origin" }),
  );
  expect(lines.join("\n")).not.toContain("attacker-secret");
});
