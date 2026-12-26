import { apikey, session } from "@substrate/database/schema";

import { setupDatabase } from "../../../../packages/database/src/testing/database/database";
import { environment } from "../environment";
import type { CommittedPublisher } from "../shared/committed";
import { allowRateLimiter } from "../shared/rate-limit/test-support";
import { createAuthPublisher } from "./realtime/publisher";
import { createAuth } from "./server";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const f = setupDatabase();

function auth() {
  const publish: CommittedPublisher = async (committed) => committed.result;
  const noMail = () => Effect.die(new Error("Unexpected email"));
  return createAuth({
    blockedEmailDomains: [],
    analytics: { identifyUser: () => {}, identifyOrganization: () => {} },
    rateLimiter: allowRateLimiter,
    organizationPurge: { purge: () => Promise.reject(new Error("Unexpected purge")) },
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
  });
}

const authUrl = (path: string) => `${environment.apiURL}/api/auth${path}`;

test("an API key verifies, is stored hashed, and never stands in for a session", async () => {
  const instance = auth();
  const assistantId = crypto.randomUUID();
  const created = await instance.api.createApiKey({
    body: { userId: "alice", metadata: { assistantId } },
  });
  expect(created.key).toMatch(/^sbx_[A-Za-z]{64}$/);
  expect(created.referenceId).toBe("alice");

  const verified = await instance.api.verifyApiKey({ body: { key: created.key } });
  expect(verified.valid).toBe(true);
  expect(verified.key?.metadata).toEqual({ assistantId });
  expect(verified.key?.rateLimitEnabled).toBe(true);

  const [stored] = await f.db.select({ key: apikey.key }).from(apikey);
  if (!stored) throw new Error("Expected a stored API key.");
  expect(stored.key).not.toBe(created.key);
  expect(stored.key).not.toContain("sbx_");

  for (const headers of [
    new Headers({ "x-api-key": created.key }),
    new Headers({ authorization: `Bearer ${created.key}` }),
  ]) {
    const response = await instance.handler(new Request(authUrl("/get-session"), { headers }));
    expect(await response.json()).toBeNull();
  }
  expect(await f.db.select().from(session)).toEqual([]);
});

test("the per-key limit refuses a burst over its maximum with a retry delay", async () => {
  const instance = auth();
  const { key } = await instance.api.createApiKey({
    body: { userId: "alice", rateLimitMax: 2 },
  });
  await instance.api.verifyApiKey({ body: { key } });
  await instance.api.verifyApiKey({ body: { key } });
  const limited = await instance.api.verifyApiKey({ body: { key } });
  expect(limited.valid).toBe(false);
  expect(limited.error).toMatchObject({
    code: "RATE_LIMITED",
    details: { tryAgainIn: expect.any(Number) },
  });
});

test.each([
  ["GET", "/token"],
  ["POST", "/api-key/create"],
  ["POST", "/api-key/verify"],
  ["GET", "/api-key/list"],
  ["POST", "/oauth2/register"],
  ["POST", "/oauth2/create-client"],
  ["GET", "/oauth2/get-clients"],
])("HTTP clients cannot call %s %s", async (method, path) => {
  const response = await auth().handler(new Request(authUrl(path), { method }));
  expect(response.status).toBe(404);
});

test("an authorization request without a resource is refused before any client lookup", async () => {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "https://client.example.com/oauth/client.json",
    redirect_uri: "https://client.example.com/callback",
    scope: "mcp",
    code_challenge: "x".repeat(43),
    code_challenge_method: "S256",
  });
  const response = await auth().handler(new Request(authUrl(`/oauth2/authorize?${query}`)));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: "invalid_target" });
});
