import { createExcelOAuthPreset } from "@substrate/contracts/mcp-connections/excel";
import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";
import type { Database } from "@substrate/database";

import { mcpBrowserCallbackPath } from "./browser-handoff";
import { createManagedOAuth } from "./oauth";
import { failure } from "./test-support";
import { openSecret, sealSecret } from "./vault";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { z } from "zod";

// SAFETY: The injected repository never reads the database; no real database method is called.
const db = {} as Database;
const identity = { organizationId: "org", userId: "maya", connectionId: "sheets" };
const browser = {
  ...identity,
  sessionId: "session",
  redirectUri: "https://app.example.com/api/v1/mcp-connections/oauth/callback",
};
const oldKey = process.env.MCP_ENCRYPTION_KEY;
beforeEach(() => {
  process.env.MCP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});
afterEach(() => {
  if (oldKey === undefined) delete process.env.MCP_ENCRYPTION_KEY;
  else process.env.MCP_ENCRYPTION_KEY = oldKey;
});

const tenantId = "11111111-1111-4111-8111-111111111111";
const excelPreset = () =>
  createExcelOAuthPreset({
    tenantId,
    clientId: "22222222-2222-4222-8222-222222222222",
    name: "Excel",
    tier: "workspace",
  });

function tokenResponse(token: { access_token: string; refresh_token?: string; scope?: string }) {
  return Response.json({ ...token, token_type: "Bearer", expires_in: 3600 });
}

function fixture(excel = false) {
  type Repository = Parameters<typeof createManagedOAuth>[0];
  type Connection = Awaited<ReturnType<NonNullable<Repository>["resolveCredential"]>>;
  const connection: Connection = {
    id: identity.connectionId,
    name: "Sheets",
    headerName: undefined,
    encryptedSecret: undefined,
    encryptedGrant: undefined,
    tier: "workspace",
    endpoint: "https://example.com/mcp",
    auth: "oauth",
    tools: ["read"],
    connected: false,
    canManage: false,
    revision: 1,
    grantVersion: 0,
    oauth: {
      clientId: "registered-client",
      authorizationUrl: "https://example.com/authorize",
      tokenUrl: "https://example.com/token",
      scopes: ["sheets.read"],
    },
  };
  if (excel) {
    Object.assign(connection, excelPreset());
    connection.encryptedSecret = sealSecret("org", "sheets", "credential", "entra-client-secret");
  }
  let pending: { stateHash: string; connectionId: string; encryptedState: string } | undefined;
  let leased = false;
  let calls = 0;
  let invalidated = 0;
  let releases = 0;
  let exchangeBody = new URLSearchParams();
  let exchangeUrl = "";
  const requested = Promise.withResolvers<void>();
  let response = () =>
    Promise.resolve(
      tokenResponse({
        access_token: "access-secret",
        refresh_token: "rotated-secret",
        scope: excel ? "Files.ReadWrite" : "sheets.read",
      }),
    );
  const repository: NonNullable<Repository> = {
    resolveCredential: async () => ({ ...connection }),
    createOAuthState: async (_, input) => {
      pending = { ...input };
    },
    consumeOAuthState: async (_, input) => {
      if (!pending || input.stateHash !== pending.stateHash) return undefined;
      const row = pending;
      pending = undefined;
      return row;
    },
    saveGrant: async (_, input) => {
      if (
        input.revision !== connection.revision ||
        input.grantVersion !== connection.grantVersion
      ) {
        throw new Error("stale grant");
      }
      connection.encryptedGrant = input.encryptedGrant;
      if (input.googleAccount) {
        connection.googleSubject = input.googleAccount.sub;
        connection.googleAccount = input.googleAccount;
        connection.tools = input.googleAccount.tools;
      }
      connection.grantVersion++;
      leased = false;
    },
    claimGrantRefresh: async () => {
      if (leased) return false;
      leased = true;
      return true;
    },
    releaseGrantRefresh: async () => {
      releases++;
      leased = false;
    },
    invalidateGrant: async () => {
      invalidated++;
      connection.encryptedGrant = undefined;
    },
  };
  const profile = { sub: "123", email: "maya@example.test", email_verified: true };
  const client = createManagedOAuth(repository, async (url, init) => {
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") return Response.json(profile);
    calls++;
    exchangeUrl = url;
    exchangeBody = new URLSearchParams(z.string().parse(init.body));
    requested.resolve();
    return response();
  });
  function expired() {
    connection.grantVersion = 1;
    connection.encryptedGrant = sealSecret(
      identity.organizationId,
      JSON.stringify([identity.connectionId, identity.userId]),
      "grant",
      JSON.stringify({
        userId: identity.userId,
        accessToken: "expired-secret",
        refreshToken: "old-refresh-secret",
        expiresAt: 0,
        scopes: excel ? ["https://graph.microsoft.com/Files.ReadWrite"] : ["sheets.read"],
      }),
    );
  }
  return {
    client,
    repository,
    connection,
    expired,
    requested: requested.promise,
    profile,
    get calls() {
      return calls;
    },
    get releases() {
      return releases;
    },
    get invalidated() {
      return invalidated;
    },
    get exchangeBody() {
      return exchangeBody;
    },
    get exchangeUrl() {
      return exchangeUrl;
    },
    get encryptedState() {
      return pending?.encryptedState ?? "";
    },
    expireState() {
      if (!pending) throw new Error("No pending state");
      const value = JSON.parse(openSecret("org", "sheets", "state", pending.encryptedState));
      pending.encryptedState = sealSecret(
        "org",
        "sheets",
        "state",
        JSON.stringify({
          ...value,
          expiresAt: 0,
        }),
      );
    },
    respond: (value: typeof response) => {
      response = value;
    },
  };
}

test("registered-client consent uses PKCE and one session-bound state", async () => {
  const f = fixture();
  const { url } = await f.client.startOAuth(db, browser);
  const params = new URL(url).searchParams;
  expect(params.get("client_id")).toBe("registered-client");
  expect(params.get("resource")).toBe(f.connection.endpoint);
  const state = params.get("state")!;
  expect(f.encryptedState).not.toContain(browser.sessionId);
  await f.client.completeOAuth(db, { ...browser, state, code: "code-secret" });
  expect(f.exchangeBody.get("code_verifier")).toBeTruthy();
  expect(
    createHash("sha256").update(f.exchangeBody.get("code_verifier")!).digest("base64url"),
  ).toBe(params.get("code_challenge")!);
  expect(f.exchangeBody.get("resource")).toBe(f.connection.endpoint);
  expect(f.connection.encryptedGrant).not.toContain("access-secret");
  expect(await f.client.oauthHeaders(db, identity)).toEqual({
    headers: { Authorization: "Bearer access-secret" },
    grantVersion: 1,
  });
  expect(
    await failure(f.client.completeOAuth(db, { ...browser, state, code: "replay" })),
  ).toMatchObject({ code: "invalid_oauth_state" });
  expect(f.calls).toBe(1);
});

test("personal Google Workspace keeps the supplied client and browser callback through token exchange", async () => {
  const f = fixture();
  const clientId = "personal.apps.googleusercontent.com";
  const preset = googleWorkspaceConnection({
    tier: "personal",
    clientId,
    secret: "personal-secret",
    services: ["sheets"],
  });
  Object.assign(f.connection, preset);
  f.connection.encryptedSecret = sealSecret("org", "sheets", "credential", preset.secret!);
  f.connection.googleLimit = { services: ["sheets"], access: "read" };
  f.respond(async () =>
    tokenResponse({
      access_token: "personal-access",
      scope: preset
        .oauth!.scopes.join(" ")
        .replace("email", "https://www.googleapis.com/auth/userinfo.email"),
    }),
  );

  const redirectUri = `https://api.example.test${mcpBrowserCallbackPath}`;
  const session = {
    ...browser,
    redirectUri,
    google: { ...f.connection.googleLimit, revision: 1, confirmExpansion: false },
  };
  const params = new URL((await f.client.startOAuth(db, session)).url).searchParams;
  expect(params.get("client_id")).toBe(clientId);
  expect(params.get("prompt")).toContain("select_account");
  expect(params.get("redirect_uri")).toBe(redirectUri);

  await f.client.completeOAuth(db, { ...session, state: params.get("state")!, code: "code" });
  expect(f.exchangeBody.get("client_id")).toBe(clientId);
  expect(f.exchangeBody.get("redirect_uri")).toBe(redirectUri);
  expect(f.exchangeBody.get("client_secret")).toBe("personal-secret");
  expect(f.connection.googleAccount?.email).toBe(f.profile.email);
  expect(f.connection.tools).toContain("sheets.get_values");
});

test("Google expansion keeps the active grant on cancellation, unverified email and account substitution", async () => {
  const f = fixture();
  const preset = googleWorkspaceConnection({
    tier: "personal",
    services: ["gmail"],
    clientId: "client",
    secret: "secret",
  });
  Object.assign(f.connection, preset);
  f.connection.googleLimit = { services: ["gmail"], access: "read" };
  f.connection.encryptedSecret = sealSecret("org", "sheets", "credential", "secret");
  f.respond(async () =>
    tokenResponse({ access_token: "first", scope: preset.oauth!.scopes.join(" ") }),
  );
  const start = async () =>
    new URL(
      (
        await f.client.startOAuth(db, {
          ...browser,
          google: { ...f.connection.googleLimit!, revision: 1, confirmExpansion: false },
        })
      ).url,
    ).searchParams;
  await f.client.completeOAuth(db, {
    ...browser,
    state: (await start()).get("state")!,
    code: "first",
  });
  f.connection.tools = f.connection.tools.filter((t) => t !== "gmail.get_draft");
  const google = {
    services: ["gmail", "docs"],
    access: "write",
    alias: "Work",
    revision: 2,
    confirmExpansion: true,
  } as const;
  for (const scenario of ["cancel", "email", "subject", "success"]) {
    const params = new URL(
      (
        await f.client.startOAuth(db, {
          ...browser,
          google: { ...google, services: [...google.services] },
        })
      ).url,
    ).searchParams;
    expect(params.has("login_hint")).toBe(false);
    f.respond(async () => tokenResponse({ access_token: "second", scope: params.get("scope")! }));
    f.profile.email_verified = scenario !== "email";
    f.profile.sub = scenario === "subject" ? "456" : "123";
    const result = f.client.completeOAuth(db, {
      ...browser,
      state: params.get("state")!,
      code: "second",
      error: scenario === "cancel" ? "access_denied" : undefined,
    });
    if (scenario === "success") await result;
    else {
      expect(await failure(result)).toMatchObject({ name: "ManagedOAuthError" });
      expect((await f.client.oauthHeaders(db, identity)).headers.Authorization).toBe(
        "Bearer first",
      );
    }
  }
  expect(f.connection.googleAccount?.alias).toBe("Work");
  expect(f.connection.tools).toContain("gmail.send_message");
  expect(f.connection.tools).toContain("docs.update_doc");
  expect(f.connection.tools).not.toContain("gmail.get_draft");
});

test("Workspace uses one consent and confidential-client exchange for all selected read services", async () => {
  const f = fixture();
  const preset = googleWorkspaceConnection({
    tier: "workspace",
    clientId: "workspace-client",
    secret: "workspace-secret",
    services: ["drive", "gmail", "calendar", "sheets"],
  });
  f.connection.googleLimit = { services: ["drive", "gmail", "calendar", "sheets"], access: "read" };
  Object.assign(f.connection, preset);
  f.connection.encryptedSecret = sealSecret("org", "sheets", "credential", preset.secret!);
  f.respond(async () =>
    tokenResponse({
      access_token: "workspace-access",
      refresh_token: "workspace-refresh",
      scope: preset.oauth!.scopes.join(" "),
    }),
  );
  const params = new URL(
    (
      await f.client.startOAuth(db, {
        ...browser,
        google: { ...f.connection.googleLimit, revision: 1, confirmExpansion: false },
      })
    ).url,
  ).searchParams;
  expect(params.get("scope")?.split(" ")).toEqual(preset.oauth!.scopes);
  expect(params.get("access_type")).toBe("offline");
  expect(params.has("resource")).toBe(false);
  await f.client.completeOAuth(db, {
    ...browser,
    state: params.get("state")!,
    code: "workspace-code",
  });
  expect(f.exchangeUrl).toBe("https://oauth2.googleapis.com/token");
  expect(f.exchangeBody.get("client_secret")).toBe("workspace-secret");
  expect(f.exchangeBody.has("resource")).toBe(false);
  expect(await f.client.oauthHeaders(db, identity)).toEqual({
    headers: { Authorization: "Bearer workspace-access" },
    grantVersion: 1,
  });
  expect(f.calls).toBe(1);
});

test("Workspace rejects partial consent rather than silently dropping selected services", async () => {
  const f = fixture();
  f.connection.googleLimit = { services: ["gmail", "sheets"], access: "read" };
  Object.assign(
    f.connection,
    googleWorkspaceConnection({
      tier: "personal",
      clientId: "client",
      secret: "secret",
      services: ["gmail", "sheets"],
    }),
  );
  f.connection.encryptedSecret = sealSecret("org", "sheets", "credential", "secret");
  f.respond(async () =>
    tokenResponse({
      access_token: "partial",
      scope: "https://www.googleapis.com/auth/gmail.readonly",
    }),
  );
  const params = new URL(
    (
      await f.client.startOAuth(db, {
        ...browser,
        google: { ...f.connection.googleLimit, revision: 1, confirmExpansion: false },
      })
    ).url,
  ).searchParams;
  expect(
    await failure(
      f.client.completeOAuth(db, { ...browser, state: params.get("state")!, code: "code" }),
    ),
  ).toMatchObject({ code: "insufficient_scope" });
  expect(f.connection.encryptedGrant).toBeUndefined();
});

test("callback rejects wrong session, issuer, and changed registration before token exchange", async () => {
  for (const scenario of ["session", "issuer", "revision"]) {
    const f = fixture();
    const { url } = await f.client.startOAuth(db, browser);
    if (scenario === "revision") f.connection.revision++;
    const input: Parameters<typeof f.client.completeOAuth>[1] = {
      ...browser,
      state: new URL(url).searchParams.get("state")!,
      code: "secret",
    };
    if (scenario === "session") input.sessionId = "other-session";
    if (scenario === "issuer") input.issuer = "https://attacker.example.com";
    expect(await failure(f.client.completeOAuth(db, input))).toMatchObject({
      code: "invalid_oauth_state",
    });
    expect(f.calls).toBe(0);
  }
});

test("expired consent state is consumed without exchanging the authorization code", async () => {
  const f = fixture();
  const { url } = await f.client.startOAuth(db, browser);
  f.expireState();
  expect(
    await failure(
      f.client.completeOAuth(db, {
        ...browser,
        state: new URL(url).searchParams.get("state")!,
        code: "secret",
      }),
    ),
  ).toMatchObject({ code: "invalid_oauth_state" });
  expect(f.calls).toBe(0);
});

test("concurrent refresh sends one request and persists the rotated refresh token", async () => {
  const f = fixture();
  f.expired();
  const gate = Promise.withResolvers<Response>();
  f.respond(() => gate.promise);
  const first = f.client.oauthHeaders(db, identity);
  await f.requested;
  const second = f.client.oauthHeaders(db, identity);
  gate.resolve(
    tokenResponse({
      access_token: "fresh",
      refresh_token: "rotated",
    }),
  );
  expect(await first).toEqual({ headers: { Authorization: "Bearer fresh" }, grantVersion: 2 });
  expect(await second).toEqual(await first);
  expect(f.releases).toBe(0);
  const saved = JSON.parse(
    openSecret("org", JSON.stringify(["sheets", "maya"]), "grant", f.connection.encryptedGrant!),
  );
  expect(saved.refreshToken).toBe("rotated");
  expect(saved.scopes).toEqual(["sheets.read"]);
  expect(f.calls).toBe(1);
});

test("a completed exchange cannot supply a bearer for a later stale read", async () => {
  const f = fixture();
  f.expired();
  const stale = { ...f.connection };
  await f.client.oauthHeaders(db, identity);
  f.repository.resolveCredential = async () => stale;
  f.repository.claimGrantRefresh = async () => false;
  expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
    code: "oauth_unavailable",
  });
});

test("refresh waiters must match the database and exact encrypted grant", async () => {
  const f = fixture();
  f.expired();
  const original = f.connection.encryptedGrant;
  const gate = Promise.withResolvers<Response>();
  f.respond(() => gate.promise);
  const first = f.client.oauthHeaders(db, identity);
  await f.requested;
  // The fixture holds the lease, so independent requests must lose the claim.
  const otherDb = f.client.oauthHeaders(structuredClone(db), identity);
  f.expired();
  const replacement = f.client.oauthHeaders(db, identity);
  f.connection.encryptedGrant = original;
  gate.resolve(tokenResponse({ access_token: "first" }));
  for (const error of await Promise.all([failure(otherDb), failure(replacement)]))
    expect(error).toMatchObject({ code: "oauth_unavailable" });
  expect((await first).headers.Authorization).toBe("Bearer first");
});

test("refresh rejects a version change after saving even if ciphertext is unchanged", async () => {
  const f = fixture();
  f.expired();
  const save = f.repository.saveGrant;
  f.repository.saveGrant = async (db, input) => {
    await save(db, input);
    f.connection.grantVersion++;
  };
  expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
    code: "reconnect_required",
  });
});

test("a lost claim reuses only a committed successor without a second exchange", async () => {
  const f = fixture();
  f.expired();
  f.repository.claimGrantRefresh = async () => false;
  expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
    code: "oauth_unavailable",
  });
  f.repository.claimGrantRefresh = async () => {
    f.connection.grantVersion++;
    f.connection.encryptedGrant = sealSecret(
      identity.organizationId,
      JSON.stringify([identity.connectionId, identity.userId]),
      "grant",
      JSON.stringify({
        userId: identity.userId,
        accessToken: "winner",
        expiresAt: Date.now() + 120_000,
        scopes: ["sheets.read"],
      }),
    );
    return false;
  };
  expect(await f.client.oauthHeaders(db, identity)).toEqual({
    headers: { Authorization: "Bearer winner" },
    grantVersion: 2,
  });
  expect(f.calls).toBe(0);
  expect(f.releases).toBe(0);
});

test("a shared outage releases the lease and permits a later refresh", async () => {
  const f = fixture();
  f.expired();
  const gate = Promise.withResolvers<Response>();
  f.respond(() => gate.promise);
  const first = failure(f.client.oauthHeaders(db, identity));
  await f.requested;
  const second = failure(f.client.oauthHeaders(db, identity));
  gate.resolve(Response.json({}, { status: 503 }));
  for (const error of await Promise.all([first, second]))
    expect(error).toMatchObject({ code: "oauth_unavailable" });
  expect(f.releases).toBe(1);
  f.respond(async () => tokenResponse({ access_token: "retry" }));
  expect(await f.client.oauthHeaders(db, identity)).toMatchObject({
    headers: { Authorization: "Bearer retry" },
  });
  expect(f.calls).toBe(2);
});

test("transient failures preserve consent, but explicit invalid_grant requires reconnect", async () => {
  for (const status of [503, 400]) {
    const f = fixture();
    f.expired();
    f.respond(async () =>
      Response.json(
        {
          error: "invalid_grant",
          error_description: "provider-secret",
        },
        { status },
      ),
    );
    expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
      code: status === 400 ? "reconnect_required" : "oauth_unavailable",
    });
    expect(f.invalidated).toBe(status === 400 ? 1 : 0);
  }
});

test("disconnect during refresh cannot resurrect or return the refreshed grant", async () => {
  const f = fixture();
  f.expired();
  f.respond(async () => {
    f.connection.grantVersion++;
    f.connection.encryptedGrant = undefined;
    return tokenResponse({ access_token: "late-secret" });
  });
  expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
    message: "stale grant",
  });
  expect(f.connection.encryptedGrant).toBeUndefined();
});

test("reduced scopes and another user's encrypted grant are never used", async () => {
  const f = fixture();
  f.expired();
  f.respond(async () =>
    tokenResponse({
      access_token: "secret",
      scope: "unrelated",
    }),
  );
  expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
    code: "insufficient_scope",
  });
  expect(
    await failure(f.client.oauthHeaders(db, { ...identity, userId: "another-user" })),
  ).toMatchObject({ code: "reconnect_required" });
  expect(f.calls).toBe(1);
});

test("Entra v2 uses a tenant-specific confidential client and PKCE without MCP resource", async () => {
  const f = fixture(true);
  const { url } = await f.client.startOAuth(db, browser);
  const authorization = new URL(url);
  expect(`${authorization.origin}${authorization.pathname}`).toBe(
    excelPreset().oauth!.authorizationUrl,
  );
  expect(authorization.searchParams.get("scope")).toBe(
    "https://graph.microsoft.com/Files.ReadWrite offline_access",
  );
  expect(authorization.searchParams.has("resource")).toBe(false);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorization.searchParams.has("client_secret")).toBe(false);
  await f.client.completeOAuth(db, {
    ...browser,
    state: authorization.searchParams.get("state")!,
    code: "entra-code",
    issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
  });
  expect(f.exchangeUrl).toBe(excelPreset().oauth!.tokenUrl);
  expect(f.exchangeBody.get("client_secret")).toBe("entra-client-secret");
  expect(f.exchangeBody.get("scope")).toBe(
    "https://graph.microsoft.com/Files.ReadWrite offline_access",
  );
  expect(f.exchangeBody.has("resource")).toBe(false);
  expect(
    createHash("sha256").update(f.exchangeBody.get("code_verifier")!).digest("base64url"),
  ).toBe(authorization.searchParams.get("code_challenge")!);
  // Entra omits offline_access and can return unqualified Graph scopes.
  expect(await f.client.oauthHeaders(db, identity)).toEqual({
    headers: { Authorization: "Bearer access-secret" },
    grantVersion: 1,
  });
});

test("Entra refresh stays on the pinned tenant token endpoint and preserves omitted scopes", async () => {
  const f = fixture(true);
  f.expired();
  f.respond(async () =>
    tokenResponse({
      access_token: "fresh-graph",
      refresh_token: "rotated-graph",
    }),
  );
  expect(await f.client.oauthHeaders(db, identity)).toEqual({
    headers: { Authorization: "Bearer fresh-graph" },
    grantVersion: 2,
  });
  expect(f.exchangeUrl).toBe(excelPreset().oauth!.tokenUrl);
  expect(f.exchangeBody.get("grant_type")).toBe("refresh_token");
  expect(f.exchangeBody.get("scope")).toBe(
    "https://graph.microsoft.com/Files.ReadWrite offline_access",
  );
  expect(f.exchangeBody.has("resource")).toBe(false);
  const saved = JSON.parse(
    openSecret("org", JSON.stringify(["sheets", "maya"]), "grant", f.connection.encryptedGrant!),
  );
  expect(saved.refreshToken).toBe("rotated-graph");
  expect(saved.scopes).toEqual(["https://graph.microsoft.com/Files.ReadWrite"]);
  expect(f.calls).toBe(1);
});

test("Entra callback rejects another tenant issuer before exchanging the code", async () => {
  const f = fixture(true);
  const { url } = await f.client.startOAuth(db, browser);
  expect(
    await failure(
      f.client.completeOAuth(db, {
        ...browser,
        state: new URL(url).searchParams.get("state")!,
        code: "entra-code",
        issuer: "https://login.microsoftonline.com/33333333-3333-4333-8333-333333333333/v2.0",
      }),
    ),
  ).toMatchObject({ code: "invalid_oauth_state" });
  expect(f.calls).toBe(0);
});

test("Graph grants cannot be redirected to MCP endpoints or mismatched token authorities", async () => {
  for (const scenario of ["resource", "token", "common", "secret"]) {
    const f = fixture(true);
    f.expired();
    if (scenario === "resource") f.connection.endpoint = "https://mcp.example.com/mcp";
    if (scenario === "token") f.connection.oauth!.tokenUrl = "https://attacker.example.com/token";
    if (scenario === "common")
      f.connection.oauth!.authorizationUrl =
        "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
    if (scenario === "secret") f.connection.encryptedSecret = undefined;
    expect(await failure(f.client.startOAuth(db, browser))).toMatchObject({
      code: "oauth_unavailable",
    });
    expect(await failure(f.client.oauthHeaders(db, identity))).toMatchObject({
      code: "oauth_unavailable",
    });
    expect(f.calls).toBe(0);
  }
});

test("Entra accepts qualified Graph read-write scope but rejects an unrelated audience or reduced scope", async () => {
  for (const scope of [
    "https://graph.microsoft.com/Files.ReadWrite",
    "Files.Read",
    "https://workiq.svc.cloud.microsoft/Files.ReadWrite",
  ]) {
    const f = fixture(true);
    f.expired();
    f.respond(async () =>
      tokenResponse({
        access_token: "graph",
        scope,
      }),
    );
    const result = f.client.oauthHeaders(db, identity);
    if (scope === "https://graph.microsoft.com/Files.ReadWrite")
      expect(await result).toEqual({ headers: { Authorization: "Bearer graph" }, grantVersion: 2 });
    else expect(await failure(result)).toMatchObject({ code: "insufficient_scope" });
  }
});
