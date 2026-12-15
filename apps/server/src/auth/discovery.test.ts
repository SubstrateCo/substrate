import type { Database } from "@substrate/database/trusted";

import { createApp } from "../app";
import { environment } from "../environment";
import { allowRateLimiter } from "../shared/rate-limit/test-support";
import { appFixture } from "../test-support";
import { createAuthPublisher } from "./realtime/publisher";
import { createAuth } from "./server";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const unexpected = async () => {
  throw new Error("Discovery must not send mail.");
};
// SAFETY: Discovery documents are built from configuration; no request here reads the database.
const db = {} as Database;
const publish = async <T>(committed: { result: T }) => committed.result;
const auth = createAuth({
  blockedEmailDomains: [],
  analytics: { identifyUser: () => {}, identifyOrganization: () => {} },
  rateLimiter: allowRateLimiter,
  organizationPurge: { purge: unexpected },
  db,
  mail: {
    resetPassword: () => Effect.promise(unexpected),
    passwordChanged: () => Effect.promise(unexpected),
    verifyEmail: () => Effect.promise(unexpected),
    organizationInvitation: () => Effect.promise(unexpected),
    sharingInvitation: () => Effect.promise(unexpected),
  },
  publish,
  realtime: createAuthPublisher(db, publish),
  calendarSync: { trigger: () => {} },
});
const app = createApp({ ...appFixture(), auth });
const issuer = `${environment.apiURL}/api/auth`;

function expectPublic(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  expect(response.headers.get("Cache-Control")).toStartWith("public, max-age=");
}

test.each([
  "/.well-known/oauth-authorization-server/api/auth",
  "/.well-known/openid-configuration/api/auth",
  "/api/auth/.well-known/openid-configuration",
  "/api/auth/.well-known/oauth-authorization-server",
])("%s describes the issuer, its endpoints and PKCE S256", async (path) => {
  const response = await app.request(path, { headers: { Origin: "https://chatgpt.com" } });
  expectPublic(response);
  expect(await response.json()).toMatchObject({
    issuer,
    authorization_endpoint: `${issuer}/oauth2/authorize`,
    token_endpoint: `${issuer}/oauth2/token`,
    jwks_uri: `${issuer}/jwks`,
    code_challenge_methods_supported: ["S256"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    scopes_supported: expect.arrayContaining(["openid", "offline_access", "mcp"]),
    client_id_metadata_document_supported: true,
  });
});

test("the authorization server does not advertise client registration", async () => {
  const response = await app.request("/.well-known/oauth-authorization-server/api/auth");
  expect(await response.json()).not.toHaveProperty("registration_endpoint");
});

test("each assistant's MCP URL has a protected-resource document that names it and the issuer", async () => {
  const id = crypto.randomUUID();
  const response = await app.request(`/.well-known/oauth-protected-resource/mcp/a/${id}`);
  expectPublic(response);
  expect(await response.json()).toEqual({
    resource: `${environment.apiURL}/mcp/a/${id}`,
    authorization_servers: [issuer],
    scopes_supported: ["mcp", "offline_access"],
    bearer_methods_supported: ["header"],
  });
});

test("the protected-resource document is the same for any well-formed ID, so it reveals no assistant", async () => {
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  const document = async (id: string) => {
    const response = await app.request(`/.well-known/oauth-protected-resource/mcp/a/${id}`);
    return { status: response.status, body: (await response.text()).replace(id, "<id>") };
  };
  expect(await document(first)).toEqual(await document(second));
  const malformed = await app.request("/.well-known/oauth-protected-resource/mcp/a/not-an-id");
  expect(malformed.status).toBe(404);
});

test("browsers may preflight discovery from any origin, without credentials", async () => {
  const response = await app.request("/.well-known/oauth-authorization-server/api/auth", {
    method: "OPTIONS",
    headers: {
      Origin: "https://chatgpt.com",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "mcp-protocol-version",
    },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
});
