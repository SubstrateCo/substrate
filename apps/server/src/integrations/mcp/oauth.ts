import { excelOAuthTenant } from "@substrate/contracts/mcp-connections/excel";
import { selectedGoogleWorkspaceServices } from "@substrate/contracts/mcp-connections/google";
import { managedMcp, type Database } from "@substrate/database";

import { safeFetch } from "./transport";
import { openSecret, sealSecret } from "./vault";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

type Identity = { organizationId: string; userId: string; connectionId: string };
type BrowserIdentity = Identity & { sessionId: string; redirectUri: string };
type OAuthCode =
  | "reconnect_required"
  | "invalid_oauth_state"
  | "oauth_unavailable"
  | "insufficient_scope";

export class ManagedOAuthError extends Error {
  constructor(readonly code: OAuthCode) {
    super(code);
    this.name = "ManagedOAuthError";
  }
}

const registration = z.object({
  clientId: z.string().min(1),
  authorizationUrl: z.url(),
  tokenUrl: z.url(),
  scopes: z.array(z.string().min(1)),
});
const stateSchema = z.object({
  sessionHash: z.string(),
  redirectUri: z.string(),
  verifier: z.string(),
  revision: z.number(),
  grantVersion: z.number(),
  expiresAt: z.number(),
});
const grantSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: z.number(),
  scopes: z.array(z.string()),
});
const tokenSchema = z.object({
  access_token: z.string().min(1).max(32_768),
  token_type: z.string().refine((value) => value.toLowerCase() === "bearer"),
  refresh_token: z.string().min(1).max(32_768).optional(),
  expires_in: z.coerce.number().positive().max(31_536_000),
  scope: z.string().optional(),
});
type Grant = z.infer<typeof grantSchema>;

const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const nonce = () => randomBytes(32).toString("base64url");

// Registered clients are explicit trust configuration; no DCR or token-endpoint discovery.
function oauthRegistration(connection: Awaited<ReturnType<typeof managedMcp.resolve>>) {
  let excelTenant: string | undefined;
  let googleWorkspace = false;
  try {
    excelTenant = excelOAuthTenant(connection);
    googleWorkspace = selectedGoogleWorkspaceServices(connection) !== undefined;
  } catch {
    throw new ManagedOAuthError("oauth_unavailable");
  }
  const parsed = registration.safeParse(connection.oauth);
  if (!parsed.success) throw new ManagedOAuthError("oauth_unavailable");
  for (const endpoint of [parsed.data.authorizationUrl, parsed.data.tokenUrl]) {
    const url = new URL(endpoint);
    const hasCredentials = Boolean(url.username || url.password);
    if (url.protocol !== "https:" || hasCredentials || url.hash) {
      throw new ManagedOAuthError("oauth_unavailable");
    }
  }
  return { ...parsed.data, excelTenant, googleWorkspace };
}

type Registration = ReturnType<typeof oauthRegistration>;
const requiredScopes = (config: Registration) =>
  config.excelTenant ? config.scopes.filter((scope) => scope !== "offline_access") : config.scopes;

function encodeGrant(identity: Identity, grant: Grant) {
  return sealSecret(
    identity.organizationId,
    JSON.stringify([identity.connectionId, identity.userId]),
    "grant",
    JSON.stringify({
      ...grant,
      userId: identity.userId,
    }),
  );
}

function decodeGrant(identity: Identity, ciphertext: string): Grant {
  try {
    const value: unknown = JSON.parse(
      openSecret(
        identity.organizationId,
        JSON.stringify([identity.connectionId, identity.userId]),
        "grant",
        ciphertext,
      ),
    );
    return grantSchema.extend({ userId: z.literal(identity.userId) }).parse(value);
  } catch {
    throw new ManagedOAuthError("reconnect_required");
  }
}

type OAuthRepository = Pick<
  typeof managedMcp,
  | "resolve"
  | "createOAuthState"
  | "consumeOAuthState"
  | "saveGrant"
  | "claimGrantRefresh"
  | "releaseGrantRefresh"
  | "invalidateGrant"
>;

export function createManagedOAuth(repository: OAuthRepository = managedMcp, request = safeFetch) {
  async function exchange(config: Registration, body: URLSearchParams, clientSecret?: string) {
    if ((config.excelTenant || config.googleWorkspace) && !clientSecret)
      throw new ManagedOAuthError("oauth_unavailable");
    body.set("client_id", config.clientId);
    if (clientSecret) body.set("client_secret", clientSecret);
    let response: Response;
    let payload: unknown;
    try {
      response = await request(config.tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      });
      if (!response.body) throw new Error("empty");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        let chunk = await reader.read();
        while (!chunk.done) {
          size += chunk.value.byteLength;
          if (size > 65_536) throw new Error("oversize");
          chunks.push(chunk.value);
          chunk = await reader.read();
        }
      } finally {
        await reader.cancel();
      }
      payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new ManagedOAuthError("oauth_unavailable");
    }
    // Only a provider's explicit invalid_grant revokes local consent. Outages do not.
    if (!response.ok) {
      if (
        response.status === 400 &&
        z.object({ error: z.literal("invalid_grant") }).safeParse(payload).success
      ) {
        throw new ManagedOAuthError("reconnect_required");
      }
      throw new ManagedOAuthError("oauth_unavailable");
    }
    const token = tokenSchema.safeParse(payload);
    if (!token.success) throw new ManagedOAuthError("oauth_unavailable");
    return token.data;
  }

  function makeGrant(
    token: z.infer<typeof tokenSchema>,
    config: Registration,
    previous?: Grant,
  ): Grant {
    const scopes = (
      token.scope === undefined
        ? (previous?.scopes ?? requiredScopes(config))
        : token.scope.split(/\s+/).filter(Boolean)
    ).map((scope) =>
      config.excelTenant && scope === "Files.ReadWrite"
        ? "https://graph.microsoft.com/Files.ReadWrite"
        : scope,
    );
    if (requiredScopes(config).some((scope) => !scopes.includes(scope))) {
      throw new ManagedOAuthError("insufficient_scope");
    }
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? previous?.refreshToken,
      expiresAt: Date.now() + token.expires_in * 1000,
      scopes,
    };
  }

  function clientSecret(identity: Identity, ciphertext?: string) {
    return ciphertext
      ? openSecret(identity.organizationId, identity.connectionId, "credential", ciphertext)
      : undefined;
  }

  async function startOAuth(db: Database, input: BrowserIdentity): Promise<{ url: string }> {
    const connection = await repository.resolve(db, input);
    if (connection.auth !== "oauth") throw new ManagedOAuthError("oauth_unavailable");
    const config = oauthRegistration(connection);
    if ((config.excelTenant || config.googleWorkspace) && !connection.encryptedSecret)
      throw new ManagedOAuthError("oauth_unavailable");
    const redirect = new URL(input.redirectUri);
    if (redirect.protocol !== "https:" && redirect.hostname !== "localhost") {
      throw new ManagedOAuthError("oauth_unavailable");
    }
    const state = nonce();
    const verifier = nonce();
    const expiresAt = Date.now() + 10 * 60_000;
    await repository.createOAuthState(db, {
      organizationId: input.organizationId,
      userId: input.userId,
      connectionId: input.connectionId,
      stateHash: digest(state),
      revision: connection.revision,
      grantVersion: connection.grantVersion,
      expiresAt: new Date(expiresAt),
      encryptedState: sealSecret(
        input.organizationId,
        input.connectionId,
        "state",
        JSON.stringify({
          sessionHash: digest(input.sessionId),
          redirectUri: input.redirectUri,
          verifier,
          revision: connection.revision,
          grantVersion: connection.grantVersion,
          expiresAt,
        }),
      ),
    });
    const url = new URL(config.authorizationUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", input.redirectUri);
    url.searchParams.set("scope", config.scopes.join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", digest(verifier));
    url.searchParams.set("code_challenge_method", "S256");
    if (url.origin === "https://accounts.google.com") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    } else if (!config.excelTenant) {
      url.searchParams.set("resource", connection.endpoint);
    }
    return { url: url.toString() };
  }

  async function completeOAuth(
    db: Database,
    input: Omit<BrowserIdentity, "connectionId"> & {
      state: string;
      code?: string;
      error?: string;
      issuer?: string;
    },
  ): Promise<void> {
    const row = await repository.consumeOAuthState(db, {
      organizationId: input.organizationId,
      userId: input.userId,
      stateHash: digest(input.state),
    });
    if (!row) throw new ManagedOAuthError("invalid_oauth_state");
    const identity: Identity = {
      organizationId: input.organizationId,
      userId: input.userId,
      connectionId: row.connectionId,
    };
    let state: z.infer<typeof stateSchema>;
    try {
      state = stateSchema.parse(
        JSON.parse(openSecret(input.organizationId, row.connectionId, "state", row.encryptedState)),
      );
    } catch {
      throw new ManagedOAuthError("invalid_oauth_state");
    }
    const browserMismatch =
      state.sessionHash !== digest(input.sessionId) || state.redirectUri !== input.redirectUri;
    if (state.expiresAt <= Date.now() || browserMismatch)
      throw new ManagedOAuthError("invalid_oauth_state");
    if (input.error || !input.code) throw new ManagedOAuthError("invalid_oauth_state");
    const connection = await repository.resolve(db, identity);
    if (
      connection.auth !== "oauth" ||
      connection.revision !== state.revision ||
      connection.grantVersion !== state.grantVersion
    )
      throw new ManagedOAuthError("invalid_oauth_state");
    const config = oauthRegistration(connection);
    const issuer = config.excelTenant
      ? `https://login.microsoftonline.com/${config.excelTenant}/v2.0`
      : new URL(config.authorizationUrl).origin;
    if (input.issuer && input.issuer !== issuer) {
      throw new ManagedOAuthError("invalid_oauth_state");
    }
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: state.redirectUri,
      code_verifier: state.verifier,
    });
    if (config.excelTenant) {
      body.set("scope", config.scopes.join(" "));
    } else if (new URL(config.authorizationUrl).origin !== "https://accounts.google.com") {
      body.set("resource", connection.endpoint);
    }
    const token = await exchange(config, body, clientSecret(identity, connection.encryptedSecret));
    const grant = makeGrant(token, config);
    await repository.saveGrant(db, {
      ...identity,
      revision: state.revision,
      grantVersion: state.grantVersion,
      encryptedGrant: encodeGrant(identity, grant),
    });
  }

  async function oauthHeaders(db: Database, input: Identity) {
    const connection = await repository.resolve(db, input);
    if (connection.auth !== "oauth" || !connection.encryptedGrant) {
      throw new ManagedOAuthError("reconnect_required");
    }
    const config = oauthRegistration(connection);
    const grant = decodeGrant(input, connection.encryptedGrant);
    if (requiredScopes(config).some((scope) => !grant.scopes.includes(scope))) {
      throw new ManagedOAuthError("insufficient_scope");
    }
    if (grant.expiresAt > Date.now() + 60_000) {
      return {
        headers: { Authorization: `Bearer ${grant.accessToken}` },
        grantVersion: connection.grantVersion,
      };
    }
    if (!grant.refreshToken) throw new ManagedOAuthError("reconnect_required");
    const leaseId = nonce();
    const version = {
      ...input,
      revision: connection.revision,
      grantVersion: connection.grantVersion,
    };
    const claimed = await repository.claimGrantRefresh(db, {
      ...version,
      leaseId,
      expiresAt: new Date(Date.now() + 120_000),
    });
    if (!claimed) throw new ManagedOAuthError("oauth_unavailable");
    try {
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: grant.refreshToken,
      });
      if (config.excelTenant) {
        body.set("scope", config.scopes.join(" "));
      } else if (new URL(config.authorizationUrl).origin !== "https://accounts.google.com") {
        body.set("resource", connection.endpoint);
      }
      const token = await exchange(config, body, clientSecret(input, connection.encryptedSecret));
      const refreshed = makeGrant(token, config, grant);
      const encryptedGrant = encodeGrant(input, refreshed);
      await repository.saveGrant(db, {
        ...version,
        leaseId,
        encryptedGrant,
      });
      // Do not release an access token if disconnect or membership loss won the race.
      const current = await repository.resolve(db, input);
      if (current.encryptedGrant !== encryptedGrant || current.revision !== connection.revision) {
        throw new ManagedOAuthError("reconnect_required");
      }
      return {
        headers: { Authorization: `Bearer ${refreshed.accessToken}` },
        grantVersion: current.grantVersion,
      };
    } catch (error) {
      if (error instanceof ManagedOAuthError && error.code === "reconnect_required") {
        await repository.invalidateGrant(db, version);
      }
      throw error;
    } finally {
      await repository.releaseGrantRefresh(db, { ...input, leaseId });
    }
  }

  return { startOAuth, completeOAuth, oauthHeaders };
}

export const { startOAuth, completeOAuth, oauthHeaders } = createManagedOAuth();
