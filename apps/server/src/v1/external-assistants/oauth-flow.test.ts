import { decodeSignedRequest, externalMcpUrl } from "@substrate/contracts/external-assistants";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { createRepositories } from "@substrate/database";
import { externalAssistantRepositories } from "@substrate/database/external-assistants";
import {
  account,
  externalAssistants,
  member,
  oauthConsent,
  oauthResource,
  session,
  userAgents,
  verification,
} from "@substrate/database/schema";
import { ensureHumanActor, measureDatabaseWork } from "@substrate/database/trusted";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { createExternalOAuthGateway } from "../../auth/external-oauth";
import { createAuthPublisher } from "../../auth/realtime/publisher";
import { createAuth } from "../../auth/server";
import { createSessionApi } from "../../auth/session-api";
import { environment } from "../../environment";
import { createExternalMcpService } from "../../mcp/service";
import type { CommittedPublisher } from "../../shared/committed";
import { allowRateLimiter } from "../../shared/rate-limit/test-support";
import { createScopes } from "../../shared/scope/scope";
import { createClientApp, createTestServices } from "../../test-support";
import { createAgentService } from "../agents/service";
import { createSharpImageCodec } from "../files/images/image";
import { memoryStorage } from "../mcp/test-support";
import { createExternalKeyIssuer } from "./keys";
import { createExternalAssistantOAuthService } from "./oauth-service";
import { createExternalAssistantService } from "./service";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { createHash } from "node:crypto";
import { z } from "zod";

const f = setupDatabase();
const api = environment.apiURL;
const clientId = "https://chatgpt.example.com/oauth/client.json";
const redirectUri = "https://chatgpt.example.com/connector/callback";
/** The client's Client ID Metadata Document, served instead of a fetch over the network. */
const clientDocument = {
  client_id: clientId,
  client_name: "ChatGPT",
  redirect_uris: [redirectUri],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
};

const noMail = () => Effect.void;

function fixture() {
  const hints: RealtimeHint[] = [];
  const publish: CommittedPublisher = async (committed) => {
    hints.push(...committed.hints);
    return committed.result;
  };
  const fetched: string[] = [];
  const auth = createAuth({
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
    fetchClientMetadata: async (input) => {
      fetched.push(new Request(input).url);
      return Response.json(clientDocument);
    },
  });
  const gateway = createExternalOAuthGateway(auth, { apiURL: api });
  const oauth = createExternalAssistantOAuthService({ db: f.db, publish, apiURL: api, gateway });
  const mcp = createExternalMcpService({
    db: f.db,
    publish,
    storage: memoryStorage(),
    images: createSharpImageCodec(),
    apiURL: api,
    oauth: gateway,
  });
  const app = createClientApp({
    ready: async () => true,
    rateLimiter: allowRateLimiter,
    auth,
    services: {
      ...createTestServices(),
      externalMcp: mcp,
      externalAssistantOAuth: oauth,
      agents: createAgentService({ publish, apiURL: api, oauthResources: oauth }),
      externalAssistants: createExternalAssistantService({
        publish,
        assistants: externalAssistantRepositories(f.db),
        issueKey: createExternalKeyIssuer(auth),
      }),
    },
    scopes: createScopes({
      rateLimiter: allowRateLimiter,
      api: createSessionApi(auth.api),
      repositories: createRepositories(f.db),
    }),
    publish,
    trustedOrigins: environment.trustedOrigins,
  });
  // Only plain requests: the app's full route types are too deep for these helpers.
  const request = async (path: string, init?: RequestInit) => app.request(path, init);
  return { app: { request }, auth, mcp, hints, fetched };
}

type Fixture = ReturnType<typeof fixture>;

/** Signs a fixture user in with a password, as the browser does, in the fixture's workspace. */
async function signIn({ auth, app }: Fixture, userId: string, email: string) {
  const context = await auth.$context;
  await f.db.insert(account).values({
    id: crypto.randomUUID(),
    userId,
    accountId: userId,
    providerId: "credential",
    password: await context.password.hash("correct horse battery"),
  });
  const response = await app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: environment.webURL },
    body: JSON.stringify({ email, password: "correct horse battery" }),
  });
  expect(response.status).toBe(200);
  // Only the session token: the cached session cookie would hide the workspace set below.
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0]!)
    .filter((value) => value.includes("session_token"))
    .join("; ");
  await f.db
    .update(session)
    .set({ activeOrganizationId: f.orgA })
    .where(eq(session.userId, userId));
  return cookie;
}

/** A product API request body: the input fields of one route. */
type RequestBody = Record<string, string | boolean>;
type Envelope<T> = { success: true; data: T } | { success: false; error: { code: string } };
const envelope = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z.object({ code: z.string() }).optional(),
});

/** One product API call as the signed-in browser makes it; the data is checked with `data`. */
async function call<T>(
  { app }: Fixture,
  cookie: string,
  path: string,
  body: RequestBody,
  data: z.ZodType<T>,
): Promise<Envelope<T>> {
  // The agents' routes take an assistant's settings; the assistants' keep its connection.
  const url = path.startsWith("/api/") ? path : `/api/v1/external-assistants${path}`;
  const response = await app.request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: environment.webURL, Cookie: cookie },
    body: JSON.stringify(body),
  });
  const parsed = envelope.parse(await response.json());
  if (parsed.success) return { success: true, data: data.parse(parsed.data) };
  return { success: false, error: parsed.error ?? { code: "UNKNOWN" } };
}

const createdAssistant: z.ZodType<{ id: string }> = z.object({ id: z.string() });

async function createAssistant(fx: Fixture, cookie: string, provider: string, name: string) {
  const created = await call(
    fx,
    cookie,
    "/api/v1/agents/actors/external",
    { provider, name },
    createdAssistant,
  );
  if (!created.success) throw new Error(`Assistant not created: ${created.error.code}`);
  return created.data.id;
}

/** A PKCE pair: the verifier the client keeps and the S256 challenge it sends. */
function pkce() {
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The browser's authorization request; returns where the server sends it. */
async function authorize(
  fx: Fixture,
  cookie: string | undefined,
  resource: string,
  challenge: string,
) {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "mcp offline_access",
    state: "state-1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource,
  });
  const response = await fx.app.request(`/api/auth/oauth2/authorize?${query}`, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  expect(response.status).toBe(302);
  return new URL(response.headers.get("Location")!);
}

const consentContext = z.object({
  client: z.object({ name: z.string().nullable(), origin: z.string() }),
  workspace: z.object({ name: z.string() }),
  assistant: z.object({
    id: z.string(),
    name: z.string(),
    avatar: z.string(),
    provider: z.string(),
  }),
});
const redirect = z.object({ redirectUrl: z.string() });
const tokens = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  token_type: z.string(),
});

async function token(fx: Fixture, form: Record<string, string>) {
  return fx.app.request("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, ...form }),
  });
}

/**
 * Follows the provider's redirect to one of its pages (`loginPage`, `consentPage`): the API page
 * forwards to the web page, which carries the signed query byte for byte in `oauth`.
 */
async function providerPage(fx: Fixture, hop: URL) {
  expect(hop.origin).toBe(new URL(api).origin);
  const response = await fx.app.request(`${hop.pathname}${hop.search}`);
  expect(response.status).toBe(302);
  const page = new URL(response.headers.get("Location")!);
  const oauthQuery = decodeSignedRequest(page.searchParams.get("oauth") ?? undefined);
  // Exactly the query the provider signed, not a parsed and rebuilt copy.
  expect(oauthQuery).toBe(hop.search.slice(1));
  return { page, oauthQuery: oauthQuery! };
}

/** Signs in through the consent page and exchanges the code: a connected client's tokens. */
async function connect(fx: Fixture, cookie: string, assistantId: string) {
  const { verifier, challenge } = pkce();
  const hop = await authorize(fx, cookie, externalMcpUrl(api, assistantId), challenge);
  const { page, oauthQuery } = await providerPage(fx, hop);
  expect(`${page.origin}${page.pathname}`).toBe(`${environment.webURL}/oauth/consent`);
  const decided = await call(fx, cookie, "/oauth/consent", { oauthQuery, accept: true }, redirect);
  if (!decided.success) throw new Error(`Consent failed: ${decided.error.code}`);
  const back = new URL(decided.data.redirectUrl);
  expect(`${back.origin}${back.pathname}`).toBe(redirectUri);
  expect(back.searchParams.get("state")).toBe("state-1");
  const exchanged = await token(fx, {
    grant_type: "authorization_code",
    code: back.searchParams.get("code")!,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  expect(exchanged.status).toBe(200);
  return { ...tokens.parse(await exchanged.json()), oauthQuery };
}

function mcp(
  fx: Fixture,
  credential: string | undefined,
  path: string,
  method: string,
  params = {},
) {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  });
  if (credential) headers.set("Authorization", `Bearer ${credential}`);
  return fx.app.request(path, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function seen(response: Response) {
  return {
    status: response.status,
    challenge: response.headers.get("WWW-Authenticate"),
    body: await response.text(),
  };
}

const initializeParams = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "chatgpt", version: "1" },
};

test("an OAuth assistant connects end to end, and disconnect, re-consent and removal take effect at once", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const alice = await signIn(fx, "alice", "alice@example.com");
  const bob = await signIn(fx, "bob", "bob@example.com");
  const dotsId = await createAssistant(fx, alice, "openai_dots", "Dots");
  const otherId = await createAssistant(fx, alice, "openai_dots", "Second dot");
  const mcpUrl = externalMcpUrl(api, dotsId);
  const ownPath = `/mcp/a/${dotsId}`;

  // Creating the assistant registered its resource, with the columns the plugin's own API writes.
  const [registered] = await f.db
    .select()
    .from(oauthResource)
    .where(eq(oauthResource.identifier, mcpUrl));
  await fx.auth.api.adminCreateOAuthResource({
    body: { identifier: "https://reference.example.com/mcp" },
    headers: { Cookie: alice },
  });
  const [reference] = await f.db
    .select()
    .from(oauthResource)
    .where(eq(oauthResource.identifier, "https://reference.example.com/mcp"));
  const policy = ({
    id: _i,
    identifier: _r,
    name: _n,
    metadata: _m,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  }: typeof oauthResource.$inferSelect) => rest;
  expect(policy(registered!)).toEqual(policy(reference!));
  expect(registered!.metadata).toEqual({ assistantId: dotsId });

  // Discovery names the resource; an unauthenticated call points at it.
  const document = await fx.app.request(`/.well-known/oauth-protected-resource/mcp/a/${dotsId}`);
  expect(await document.json()).toMatchObject({ resource: mcpUrl });
  const anonymous = await seen(await mcp(fx, undefined, ownPath, "tools/list"));
  expect(anonymous.status).toBe(401);
  expect(anonymous.challenge).toBe(
    `Bearer resource_metadata="${api}/.well-known/oauth-protected-resource/mcp/a/${dotsId}"`,
  );

  // Not signed in: the provider sends the browser to the web sign-in page with the signed request.
  const loginPage = await providerPage(
    fx,
    await authorize(fx, undefined, mcpUrl, pkce().challenge),
  );
  expect(`${loginPage.page.origin}${loginPage.page.pathname}`).toBe(`${environment.webURL}/login`);
  expect(new URLSearchParams(loginPage.oauthQuery).get("sig")).toBeTruthy();
  expect(fx.fetched).toEqual([clientId]);

  // The consent page's context, for the owner only.
  const { challenge } = pkce();
  const oauthQuery = (await authorize(fx, alice, mcpUrl, challenge)).search.slice(1);
  expect(await call(fx, alice, "/oauth/consent-context", { oauthQuery }, consentContext)).toEqual({
    success: true,
    data: {
      client: { name: "ChatGPT", origin: "https://chatgpt.example.com" },
      workspace: { name: "A" },
      assistant: { id: dotsId, name: "Dots", provider: "openai_dots", avatar: expect.any(String) },
    },
  });
  const tampered = oauthQuery.replace(
    encodeURIComponent(mcpUrl),
    encodeURIComponent(externalMcpUrl(api, otherId)),
  );
  expect(
    await call(fx, alice, "/oauth/consent-context", { oauthQuery: tampered }, consentContext),
  ).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  // Another member of the workspace cannot see or allow this assistant, through any route.
  for (const [path, body] of [
    ["/oauth/consent-context", { oauthQuery }],
    ["/oauth/consent", { oauthQuery, accept: true }],
  ] as const)
    expect(await call(fx, bob, path, body, z.unknown())).toMatchObject({
      success: false,
      error: { code: "NOT_FOUND" },
    });
  const direct = await fx.app.request("/api/auth/oauth2/consent", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: environment.webURL, Cookie: bob },
    body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
  });
  expect(direct.status).toBe(404);

  // Allow, then the token works on the assistant's own URL.
  fx.hints.length = 0;
  const first = await connect(fx, alice, dotsId);
  expect(fx.hints).toContainEqual({ audience: realtimeKeys.user("alice"), domain: "agents" });
  const initialized = await mcp(fx, first.access_token, ownPath, "initialize", initializeParams);
  expect(initialized.status).toBe(200);
  const overview = await mcp(fx, first.access_token, ownPath, "tools/call", {
    name: "get_overview",
    arguments: {},
  });
  expect(await overview.json()).toMatchObject({
    result: { structuredContent: { assistant: { id: dotsId, mcpUrl } } },
  });
  const settings = await call(
    fx,
    alice,
    // The agents' one list shows an assistant's connection.
    "/api/v1/agents/list",
    {},
    z.object({
      agents: z.array(
        z.object({
          id: z.string(),
          connection: z.object({ kind: z.string(), connectedAt: z.string().nullable() }).optional(),
        }),
      ),
    }),
  );
  if (!settings.success) throw new Error("No settings");
  expect(settings.data.agents.find((item) => item.id === dotsId)?.connection).toMatchObject({
    kind: "oauth",
    connectedAt: expect.any(String),
  });

  // One read per request once the signing keys are cached.
  await fx.mcp.authenticateToken(first.access_token, dotsId);
  expect(
    (await measureDatabaseWork(() => fx.mcp.authenticateToken(first.access_token, dotsId)))
      .statements,
  ).toBe(1);

  // Every refusal looks the same: a garbage token, another assistant's audience.
  const garbage = await seen(await mcp(fx, "not-a-token", `/mcp/a/${otherId}`, "tools/list"));
  expect(garbage.status).toBe(401);
  expect(garbage.challenge).toContain('error="invalid_token"');
  expect(await seen(await mcp(fx, first.access_token, `/mcp/a/${otherId}`, "tools/list"))).toEqual(
    garbage,
  );
  // The legacy path takes keys only.
  const legacy = await seen(await mcp(fx, first.access_token, "/mcp", "tools/list"));
  expect(legacy).toMatchObject({ status: 401, challenge: 'Bearer error="invalid_token"' });

  // Off refuses the token; on again accepts it.
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, dotsId));
  expect((await mcp(fx, first.access_token, ownPath, "tools/list")).status).toBe(401);
  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, dotsId));
  expect((await mcp(fx, first.access_token, ownPath, "tools/list")).status).toBe(200);

  // Disconnect: the same token is refused at once, and the refresh token is gone.
  expect(await call(fx, alice, "/oauth/disconnect", { id: dotsId }, z.null())).toEqual({
    success: true,
    data: null,
  });
  expect((await mcp(fx, first.access_token, ownPath, "tools/list")).status).toBe(401);
  const refreshed = await token(fx, {
    grant_type: "refresh_token",
    refresh_token: first.refresh_token,
  });
  expect(refreshed.status).toBe(400);

  // A new consent connects again; tokens from before it stay refused.
  await Bun.sleep(1100);
  const second = await connect(fx, alice, dotsId);
  expect((await mcp(fx, second.access_token, ownPath, "tools/list")).status).toBe(200);
  expect((await mcp(fx, first.access_token, ownPath, "tools/list")).status).toBe(401);

  // A key assistant's key still works on its own URL beside OAuth.
  const museId = await createAssistant(fx, alice, "muse", "Muse");
  const issued = await call(fx, alice, "/key", { id: museId }, z.object({ key: z.string() }));
  if (!issued.success) throw new Error("No key");
  expect((await mcp(fx, issued.data.key, `/mcp/a/${museId}`, "tools/list")).status).toBe(200);

  // Removal deletes the resource and refuses the tokens.
  expect(await call(fx, alice, "/api/v1/agents/actors/delete", { id: dotsId }, z.null())).toEqual({
    success: true,
    data: null,
  });
  expect(
    await f.db.select().from(oauthResource).where(eq(oauthResource.identifier, mcpUrl)),
  ).toEqual([]);
  expect((await mcp(fx, second.access_token, ownPath, "tools/list")).status).toBe(401);
});

test("a missing resource is registered again at authorization, only for a live OAuth assistant", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const alice = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, alice, "openai_dots", "Dots");
  const museId = await createAssistant(fx, alice, "muse", "Muse");
  await f.db.delete(oauthResource);
  const consent = await authorize(fx, alice, externalMcpUrl(api, dotsId), pkce().challenge);
  expect(consent.pathname).toBe("/oauth/consent");
  const refused = await authorize(fx, alice, externalMcpUrl(api, museId), pkce().challenge);
  expect(refused.searchParams.get("error")).toBe("invalid_target");
  expect(
    (await f.db.select({ identifier: oauthResource.identifier }).from(oauthResource)).map(
      (row) => row.identifier,
    ),
  ).toEqual([externalMcpUrl(api, dotsId)]);
});

test("a key assistant offers no consent, and an assistant that is off says so", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const alice = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, alice, "openai_dots", "Dots");
  const oauthQuery = (
    await authorize(fx, alice, externalMcpUrl(api, dotsId), pkce().challenge)
  ).search.slice(1);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, dotsId));
  expect(
    await call(fx, alice, "/oauth/consent-context", { oauthQuery }, z.unknown()),
  ).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  // Cancel needs no assistant check: it returns the provider's denial to the client.
  const cancelled = await call(
    fx,
    alice,
    "/oauth/consent",
    { oauthQuery, accept: false },
    redirect,
  );
  if (!cancelled.success) throw new Error("Cancel failed");
  expect(new URL(cancelled.data.redirectUrl).searchParams.get("error")).toBe("access_denied");
});

const byText = (x: string | null, y: string | null) => (x ?? "").localeCompare(y ?? "");

/** Makes `organizationId` the session's workspace, as the workspace switcher does. */
async function inWorkspace(userId: string, organizationId: string) {
  await f.db
    .update(session)
    .set({ activeOrganizationId: organizationId })
    .where(eq(session.userId, userId));
}

/** The claims of a JWT access token, read without verification. */
const claimsOf = (jwt: string) =>
  z
    .object({ aud: z.unknown(), assistant_id: z.string() })
    .parse(JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString()));

test("one client keeps separate, concurrent connections to several assistants of one owner and of others", async () => {
  await f.verifyEmails();
  // Alice is also a member of the second workspace.
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  await ensureHumanActor(f.db, { organizationId: f.orgB, userId: "alice" });
  const fx = fixture();
  const alice = await signIn(fx, "alice", "alice@example.com");
  const bob = await signIn(fx, "bob", "bob@example.com");
  const aId = await createAssistant(fx, alice, "openai_dots", "Dot A");
  await inWorkspace("alice", f.orgB);
  const bId = await createAssistant(fx, alice, "openai_dots", "Dot B");
  const pathOf = (id: string) => `/mcp/a/${id}`;
  const works = async (accessToken: string, id: string) =>
    (await mcp(fx, accessToken, pathOf(id), "tools/list")).status;

  const a = await connect(fx, alice, aId);
  const b = await connect(fx, alice, bId);
  // Each token names its own assistant, as the consent's reference.
  expect(claimsOf(a.access_token).assistant_id).toBe(aId);
  expect(claimsOf(b.access_token).assistant_id).toBe(bId);
  // One consent per assistant, not one per client and user.
  const consents = await f.db
    .select({ referenceId: oauthConsent.referenceId, resources: oauthConsent.resources })
    .from(oauthConsent)
    .where(eq(oauthConsent.userId, "alice"));
  expect(consents.map((row) => row.referenceId).toSorted(byText)).toEqual(
    [aId, bId].toSorted(byText),
  );
  expect(await works(a.access_token, aId)).toBe(200);
  expect(await works(b.access_token, bId)).toBe(200);
  expect(await works(a.access_token, bId)).toBe(401);
  expect(await works(b.access_token, aId)).toBe(401);
  // Allowing B again needs no consent page: its own consent stands.
  const again = await authorize(fx, alice, externalMcpUrl(api, bId), pkce().challenge);
  expect(`${again.origin}${again.pathname}`).toBe(redirectUri);

  // Refreshing A after B was allowed works, and stays A's.
  const refreshedA = tokens.parse(
    await (await token(fx, { grant_type: "refresh_token", refresh_token: a.refresh_token })).json(),
  );
  expect(claimsOf(refreshedA.access_token).assistant_id).toBe(aId);
  expect(await works(refreshedA.access_token, aId)).toBe(200);

  // Disconnecting B stops B at once and leaves A's token and refresh working.
  expect(await call(fx, alice, "/oauth/disconnect", { id: bId }, z.null())).toEqual({
    success: true,
    data: null,
  });
  expect(await works(b.access_token, bId)).toBe(401);
  expect(
    (await token(fx, { grant_type: "refresh_token", refresh_token: b.refresh_token })).status,
  ).toBe(400);
  expect(await works(refreshedA.access_token, aId)).toBe(200);
  const refreshedAgain = await token(fx, {
    grant_type: "refresh_token",
    refresh_token: refreshedA.refresh_token,
  });
  expect(refreshedAgain.status).toBe(200);
  const latestA = tokens.parse(await refreshedAgain.json());

  // Reconnect B, then remove A: B is unaffected.
  const b2 = await connect(fx, alice, bId);
  await inWorkspace("alice", f.orgA);
  expect(await call(fx, alice, "/api/v1/agents/actors/delete", { id: aId }, z.null())).toEqual({
    success: true,
    data: null,
  });
  expect(await works(latestA.access_token, aId)).toBe(401);
  expect(await works(b2.access_token, bId)).toBe(200);
  const refreshedB = await token(fx, {
    grant_type: "refresh_token",
    refresh_token: b2.refresh_token,
  });
  expect(refreshedB.status).toBe(200);

  // Another person's assistant through the same client is independent of Alice's.
  const cId = await createAssistant(fx, bob, "openai_dots", "Bob's dot");
  const c = await connect(fx, bob, cId);
  expect(await works(c.access_token, cId)).toBe(200);
  expect(await works(c.access_token, bId)).toBe(401);
  expect(await works(b2.access_token, cId)).toBe(401);
  expect(await call(fx, bob, "/oauth/disconnect", { id: cId }, z.null())).toEqual({
    success: true,
    data: null,
  });
  expect(await works(tokens.parse(await refreshedB.json()).access_token, bId)).toBe(200);
});

test("a user whose email is not verified cannot finish an assistant's sign-in", async () => {
  const fx = fixture();
  await f.verifyEmails();
  const alice = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, alice, "openai_dots", "Dots");
  // Carol signs in from the provider's sign-in page, carrying its signed request.
  const signInPage = await authorize(fx, undefined, externalMcpUrl(api, dotsId), pkce().challenge);
  const context = await fx.auth.$context;
  const carol = await context.internalAdapter.createUser(
    {
      name: "Carol",
      email: "carol@example.com",
      emailVerified: false,
    },
    { method: "email-password" },
  );
  await f.db.insert(account).values({
    id: crypto.randomUUID(),
    userId: carol.id,
    accountId: carol.id,
    providerId: "credential",
    password: await context.password.hash("correct horse battery"),
  });
  const response = await fx.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: environment.webURL },
    body: JSON.stringify({
      email: "carol@example.com",
      password: "correct horse battery",
      oauth_query: signInPage.search.slice(1),
    }),
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
  expect(response.headers.getSetCookie().some((value) => value.includes("session_token"))).toBe(
    false,
  );
});

test("the sign-in hand-off keeps the signed request intact at every hop and continues to consent", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const owner = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, owner, "openai_dots", "Dots");
  const mcpUrl = externalMcpUrl(api, dotsId);

  // Signed out: the provider sends the browser to the API's sign-in page, which forwards it.
  const toSignIn = await authorize(fx, undefined, mcpUrl, pkce().challenge);
  expect(`${toSignIn.origin}${toSignIn.pathname}`).toBe(`${api}/oauth/sign-in`);
  const login = await providerPage(fx, toSignIn);
  expect(`${login.page.origin}${login.page.pathname}`).toBe(`${environment.webURL}/login`);
  // One opaque parameter: nothing the router could parse, drop or rebuild.
  expect([...login.page.searchParams.keys()]).toEqual(["oauth"]);
  expect(new URLSearchParams(login.oauthQuery).get("resource")).toBe(mcpUrl);

  // The login form signs in with the decoded request, as a browser fetch does.
  const response = await fx.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: environment.webURL,
      "Sec-Fetch-Mode": "cors",
    },
    body: JSON.stringify({
      email: "alice@example.com",
      password: "correct horse battery",
      oauth_query: login.oauthQuery,
    }),
  });
  expect(response.status).toBe(200);
  const { url } = z
    .object({ redirect: z.literal(true), url: z.string() })
    .parse(await response.json());
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0]!)
    .filter((value) => value.includes("session_token"))
    .join("; ");

  // It continues to the consent page, never the workspace, with the request intact again.
  const toConsent = new URL(url);
  expect(`${toConsent.origin}${toConsent.pathname}`).toBe(`${api}/oauth/consent`);
  const consent = await providerPage(fx, toConsent);
  expect(`${consent.page.origin}${consent.page.pathname}`).toBe(
    `${environment.webURL}/oauth/consent`,
  );
  const context = await call(
    fx,
    cookie,
    "/oauth/consent-context",
    { oauthQuery: consent.oauthQuery },
    consentContext,
  );
  expect(context).toMatchObject({
    success: true,
    data: { assistant: { id: dotsId, name: "Dots" } },
  });

  // Signed in already: straight to consent.
  const direct = await authorize(fx, cookie, mcpUrl, pkce().challenge);
  expect(`${direct.origin}${direct.pathname}`).toBe(`${api}/oauth/consent`);

  // Someone who is not a member of the assistant's workspace gets "not available", not onboarding.
  const outsider = await signIn(fx, "outsider", "outside@example.com");
  const theirs = await providerPage(fx, await authorize(fx, outsider, mcpUrl, pkce().challenge));
  expect(
    await call(
      fx,
      outsider,
      "/oauth/consent-context",
      { oauthQuery: theirs.oauthQuery },
      z.unknown(),
    ),
  ).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
});

const requestStatus = z.object({ status: z.enum(["valid", "expired", "used", "invalid"]) });
/** Past the provider's 10-minute lifetime of a signed request. */
const afterExpiry = () => setSystemTime(new Date(Date.now() + 11 * 60_000));
afterEach(() => setSystemTime());

test("the sign-in page learns whether a request is valid, expired or invalid, and nothing else", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const owner = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, owner, "openai_dots", "Dots");
  const { oauthQuery } = await providerPage(
    fx,
    await authorize(fx, undefined, externalMcpUrl(api, dotsId), pkce().challenge),
  );
  // Public: no session is sent.
  const status = (query: string) =>
    call(fx, "", "/oauth/request-status", { oauthQuery: query }, requestStatus);
  expect(await status(oauthQuery)).toEqual({ success: true, data: { status: "valid" } });
  const tampered = oauthQuery.replace("state=state-1", "state=state-2");
  expect(tampered).not.toBe(oauthQuery);
  expect(await status(tampered)).toEqual({ success: true, data: { status: "invalid" } });
  expect(await status("sig=abc&ba_param=sig")).toEqual({
    success: true,
    data: { status: "invalid" },
  });
  afterExpiry();
  expect(await status(oauthQuery)).toEqual({ success: true, data: { status: "expired" } });
  setSystemTime();
  // Size limits: the schema refuses a long request, the route a large body.
  expect(await status("a".repeat(8193))).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  const large = await fx.app.request("/api/v1/external-assistants/oauth/request-status", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: environment.webURL },
    body: JSON.stringify({ oauthQuery: "a".repeat(20_000) }),
  });
  expect(large.status).toBe(413);
});

test("a refused request fails only the request: the same credentials sign in without it", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const owner = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, owner, "openai_dots", "Dots");
  const { oauthQuery } = await providerPage(
    fx,
    await authorize(fx, undefined, externalMcpUrl(api, dotsId), pkce().challenge),
  );
  const attempt = (oauth_query: string | undefined) =>
    fx.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: environment.webURL,
        "Sec-Fetch-Mode": "cors",
      },
      body: JSON.stringify({
        email: "alice@example.com",
        password: "correct horse battery",
        oauth_query,
      }),
    });
  const sessionCookie = (response: Response) =>
    response.headers.getSetCookie().some((value) => value.includes("session_token"));
  // Documented behaviour of the provider: an invalid or expired request fails the whole call
  // with 400 invalid_signature, before the credentials are checked, and no session is made.
  afterExpiry();
  const refused = await attempt(oauthQuery);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ error: "invalid_signature" });
  expect(sessionCookie(refused)).toBe(false);
  // What the sign-in page does next: once more without the request, which signs in.
  const retried = await attempt(undefined);
  expect(retried.status).toBe(200);
  expect(sessionCookie(retried)).toBe(true);
});

test("an expired request on Allow is refused before anything is stored", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const owner = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, owner, "openai_dots", "Dots");
  const { oauthQuery } = await providerPage(
    fx,
    await authorize(fx, owner, externalMcpUrl(api, dotsId), pkce().challenge),
  );
  afterExpiry();
  for (const accept of [true, false])
    expect(
      await call(fx, owner, "/oauth/consent", { oauthQuery, accept }, z.unknown()),
    ).toMatchObject({
      success: false,
      error: { code: "INVALID_INPUT" },
    });
  expect(await f.db.select().from(oauthConsent)).toEqual([]);
  const [row] = await f.db
    .select({ connectedAt: externalAssistants.oauthConnectedAt })
    .from(externalAssistants)
    .where(eq(externalAssistants.userAgentId, dotsId));
  expect(row!.connectedAt).toBeNull();
});

test("a request is decided once: a replay after Allow or Cancel is refused as used", async () => {
  await f.verifyEmails();
  const fx = fixture();
  const owner = await signIn(fx, "alice", "alice@example.com");
  const dotsId = await createAssistant(fx, owner, "openai_dots", "Dots");
  const mcpUrl = externalMcpUrl(api, dotsId);
  const status = (oauthQuery: string) =>
    call(fx, "", "/oauth/request-status", { oauthQuery }, requestStatus);
  const decide = (oauthQuery: string, accept: boolean) =>
    call(fx, owner, "/oauth/consent", { oauthQuery, accept }, z.unknown());
  const used = { success: false, error: { code: "CONFLICT" } };

  // Cancel, then Allow on the same request: refused, so no consent comes from a cancelled request.
  // This runs first: once a consent is stored, the provider skips the consent page altogether.
  const cancelled = (await providerPage(fx, await authorize(fx, owner, mcpUrl, pkce().challenge)))
    .oauthQuery;
  expect(await decide(cancelled, false)).toMatchObject({ success: true });
  expect(await decide(cancelled, true)).toMatchObject(used);
  expect(await f.db.select().from(oauthConsent)).toEqual([]);

  // Allow, then the browser's Back: the page and every decision read the request as used, and
  // the provider issues no second code for it.
  const allowed = (await providerPage(fx, await authorize(fx, owner, mcpUrl, pkce().challenge)))
    .oauthQuery;
  expect(await decide(allowed, true)).toMatchObject({ success: true });
  const codes = await f.db.select().from(verification);
  expect(await status(allowed)).toEqual({ success: true, data: { status: "used" } });
  expect(
    await call(fx, owner, "/oauth/consent-context", { oauthQuery: allowed }, z.unknown()),
  ).toMatchObject(used);
  expect(await decide(allowed, true)).toMatchObject(used);
  expect(await decide(allowed, false)).toMatchObject(used);
  expect(await f.db.select().from(verification)).toEqual(codes);
});
