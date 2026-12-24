import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { provisionVerifiedAccount } from "../test-support/auth";
import { testClientHeaders } from "../test-support/client-ip";
import { appOrigin } from "../test-support/environment";
import { Mailpit } from "../test-support/mailpit";
import { test } from "./fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const root = "/api/v1/operator";
const headers = { origin: appOrigin };

test("directories work without search and filter organizations and user email", async ({
  operator,
  actors: { owner, member },
  workspace,
}) => {
  const [target] = await workspace(owner, member);
  for (const path of ["/organizations", "/users"]) {
    const result = await operator.request.get(`${root}${path}`);
    expect(result.status()).toBe(200);
    expect((await result.json()).data.total).toBeGreaterThan(0);
  }
  const organizations = await operator.request.get(`${root}/organizations`, {
    params: { query: target.organizationId },
  });
  expect((await organizations.json()).data.organizations).toEqual([
    expect.objectContaining({ id: target.organizationId }),
  ]);
  const users = await operator.request.get(`${root}/users`, { params: { query: member.email } });
  expect((await users.json()).data.users).toEqual([
    expect.objectContaining({
      email: member.email,
      memberships: expect.arrayContaining([
        expect.objectContaining({ organizationId: target.organizationId }),
      ]),
    }),
  ]);
  const active = await operator.request.get(`${root}/users`, {
    params: { query: member.email, status: "active" },
  });
  expect(active.status()).toBe(200);
  expect((await active.json()).data.total).toBe(1);
  const banned = await operator.request.get(`${root}/users`, {
    params: { query: member.email, status: "banned" },
  });
  expect(banned.status()).toBe(200);
  expect((await banned.json()).data).toMatchObject({ users: [], total: 0 });
  const invalid = await operator.request.get(`${root}/users`, {
    params: { status: "deleted" },
  });
  expect(invalid.status()).toBe(400);
});

test("banning a member revokes warmed sessions and blocks password sign-in without deleting membership", async ({
  operator,
  account: owner,
  playwright,
  apiURL,
}) => {
  // Bans are permanent. Never use a shared worker actor as their target.
  const member = await playwright.request.newContext({
    baseURL: apiURL,
    extraHTTPHeaders: { ...testClientHeaders(), [apiProtocolHeader]: String(apiProtocol) },
  });
  const suffix = randomUUID();
  const credentials = {
    name: "Closed member",
    email: `closed-${suffix}@example.test`,
    password: `Integration-${suffix}!`,
  };
  try {
    await provisionVerifiedAccount({ request: member }, new Mailpit(member), credentials);
    const invitation = await owner.request.post("/api/auth/organization/invite-member", {
      headers,
      data: { organizationId: owner.organizationId, email: credentials.email, role: "member" },
    });
    expect(invitation.status()).toBe(200);
    const accepted = await member.post("/api/auth/organization/accept-invitation", {
      headers,
      data: { invitationId: (await invitation.json()).id },
    });
    expect(accepted.status()).toBe(200);
    expect(
      (
        await member.post("/api/auth/organization/set-active", {
          headers,
          data: { organizationId: owner.organizationId },
        })
      ).status(),
    ).toBe(200);
    const session = await member.get("/api/auth/get-session");
    const { user } = await session.json();
    // Warm the same renderer-facing session and workspace caches used by normal requests.
    expect(
      (
        await member.get("/api/v1/organizations/current", {
          params: { organizationId: owner.organizationId },
        })
      ).status(),
    ).toBe(200);
    const path = `${root}/users/${user.id}/ban`;
    const input = {
      expectedUserId: operator.id,
      confirmation: credentials.email,
      reason: "Integration account closed",
    };
    for (const origin of [undefined, "https://attacker.example"]) {
      const denied = await operator.request.post(path, {
        headers: origin ? { origin } : {},
        data: input,
      });
      expect(denied.status()).toBe(403);
    }
    const result = await operator.request.post(path, { headers, data: input });
    expect(result.status(), await result.text()).toBe(200);
    const banned = await operator.request.get(`${root}/users`, {
      params: { query: credentials.email, status: "banned" },
    });
    expect(banned.status()).toBe(200);
    expect((await banned.json()).data).toMatchObject({
      total: 1,
      users: [{ id: user.id, banned: true }],
    });
    const revoked = await member.get("/api/v1/organizations/current", {
      params: { organizationId: owner.organizationId },
    });
    expect(revoked.status()).toBe(401);
    const revokedAuth = await member.get("/api/auth/get-session");
    expect(await revokedAuth.json()).toBeNull();
    const signIn = await member.post("/api/auth/sign-in/email", {
      headers,
      data: { email: credentials.email, password: credentials.password },
    });
    expect(signIn.status()).toBe(403);
    const members = await owner.request.get("/api/auth/organization/list-members", {
      params: { organizationId: owner.organizationId },
    });
    expect(members.status()).toBe(200);
    expect((await members.json()).members).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: user.id })]),
    );
  } finally {
    await member.dispose();
  }
});

test("sole organization owners and operator accounts cannot be banned", async ({
  operator,
  actors: { owner },
  workspace,
}) => {
  await workspace(owner);
  const { user } = await (await owner.request.get("/api/auth/get-session")).json();
  for (const target of [
    { id: user.id, email: owner.email },
    { id: operator.id, email: operator.email },
  ]) {
    const result = await operator.request.post(`${root}/users/${target.id}/ban`, {
      headers,
      data: { expectedUserId: operator.id, confirmation: target.email, reason: "Invalid ban" },
    });
    expect(result.status()).toBe(400);
  }
});

test("organization deletion validates the slug, purges the organization and keeps user accounts", async ({
  operator,
  actors: { owner, member },
  workspace,
}) => {
  const [target] = await workspace(owner, member);
  const path = `${root}/organizations/${target.organizationId}`;
  const preview = await operator.request.get(`${path}/deletion`);
  expect(preview.status()).toBe(200);
  const { data: impact } = await preview.json();
  expect(impact.members).toBe(2);
  const input = {
    expectedUserId: operator.id,
    confirmation: impact.slug,
    reason: "Integration cleanup",
  };
  const stale = await operator.request.post(`${path}/delete`, {
    headers,
    data: { ...input, expectedUserId: "previous-operator" },
  });
  expect(stale.status()).toBe(403);
  const wrong = await operator.request.post(`${path}/delete`, {
    headers,
    data: { ...input, confirmation: "wrong-slug" },
  });
  expect(wrong.status()).toBe(400);
  const deleted = await operator.request.post(`${path}/delete`, { headers, data: input });
  expect(deleted.status(), await deleted.text()).toBe(200);
  expect((await operator.request.get(path)).status()).toBe(404);
  const account = await owner.request.get("/api/auth/get-session", {
    params: { disableCookieCache: true },
  });
  expect(account.status()).toBe(200);
  expect((await account.json()).user.email).toBe(owner.email);
});
