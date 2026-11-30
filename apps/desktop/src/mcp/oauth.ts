import {
  mcpOAuthRedirectPath,
  type McpConnectionAuth,
  type McpSignInState,
} from "@substrate/contracts/harness-runtime";

import {
  auth,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
  OAuthClientInformationFullSchema,
  OAuthClientInformationSchema,
  OAuthMetadataSchema,
  OAuthProtectedResourceMetadataSchema,
  OAuthTokensSchema,
  OpenIdProviderDiscoveryMetadataSchema,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";

/** What the vault keeps for one OAuth connection. */
export interface OAuthState {
  /** A dynamic registration. Pre-registered clients come from the connection's settings. */
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens & { obtainedAt: number };
  discovery?: OAuthDiscoveryState;
  /** The redirect URI of the last sign-in. A dynamic registration is bound to it. */
  redirectUri?: string;
}

/** Parses vault state saved by an earlier sign-in. Unknown or damaged state reads as empty. */
export function readOAuthState(json: string): OAuthState {
  try {
    const parsed = oauthStateSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

const oauthStateSchema = z.object({
  client: z.union([OAuthClientInformationFullSchema, OAuthClientInformationSchema]).optional(),
  tokens: OAuthTokensSchema.extend({ obtainedAt: z.number() }).optional(),
  discovery: z
    .object({
      authorizationServerUrl: z.string(),
      resourceMetadataUrl: z.string().optional(),
      resourceMetadata: OAuthProtectedResourceMetadataSchema.optional(),
      authorizationServerMetadata: z
        .union([OAuthMetadataSchema, OpenIdProviderDiscoveryMetadataSchema])
        .optional(),
    })
    .optional(),
  redirectUri: z.string().optional(),
});

export class SignInRequired extends Error {
  constructor() {
    super("Sign in to this connection first.");
    this.name = "SignInRequired";
  }
}

export interface OAuthConnection {
  serverUrl: string;
  auth: Extract<McpConnectionAuth, { type: "oauth" }>;
  clientSecret?: string;
  state: OAuthState;
  now: () => number;
  fetch?: FetchLike;
}

const expiryMarginMs = 60_000;

function tokenValid(tokens: OAuthState["tokens"], now: number) {
  if (!tokens?.access_token) return false;
  if (!tokens.expires_in) return true;
  return tokens.obtainedAt + tokens.expires_in * 1000 - expiryMarginMs > now;
}

export function signInState(state: OAuthState | undefined, now: number): McpSignInState {
  const tokens = state?.tokens;
  if (!tokens) return "signed-out";
  // An expired token with a refresh token renews on its next use.
  return tokenValid(tokens, now) || tokens.refresh_token ? "signed-in" : "expired";
}

const redirectFor = (port: number) => `http://127.0.0.1:${port}${mcpOAuthRedirectPath}`;

/**
 * An OAuthClientProvider over one connection's vault state. The SDK runs discovery (RFC 9728,
 * RFC 8414 and OIDC), dynamic registration (RFC 7591), PKCE, resource indicators (RFC 8707) and
 * refresh; this keeps what it learns in `state`, which the caller saves afterwards.
 */
function clientProvider(
  connection: OAuthConnection,
  redirectUri: string,
  onRedirect: (url: URL) => void,
  oauthState?: string,
) {
  const { state, auth: settings } = connection;
  let verifier: string | undefined;
  let preRegistered: OAuthClientInformationMixed | undefined;
  if (settings.clientId) {
    preRegistered = { client_id: settings.clientId };
    if (connection.clientSecret) preRegistered.client_secret = connection.clientSecret;
  }
  const metadata: OAuthClientMetadata = {
    client_name: "Substrate",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
  if (settings.scopes?.length) metadata.scope = settings.scopes.join(" ");
  const provider: OAuthClientProvider = {
    redirectUrl: redirectUri,
    clientMetadata: metadata,
    clientInformation: () => preRegistered ?? state.client,
    saveClientInformation(information) {
      if (!preRegistered) state.client = information;
    },
    tokens: () => state.tokens,
    saveTokens(tokens) {
      state.tokens = { ...tokens, obtainedAt: connection.now() };
    },
    redirectToAuthorization: onRedirect,
    saveCodeVerifier(value) {
      verifier = value;
    },
    codeVerifier() {
      if (!verifier) throw new Error("The sign-in has no code verifier.");
      return verifier;
    },
    discoveryState: () => state.discovery,
    saveDiscoveryState(discovery) {
      state.discovery = discovery;
    },
    invalidateCredentials(scope) {
      if (scope === "all" || scope === "client") state.client = undefined;
      if (scope === "all" || scope === "tokens") state.tokens = undefined;
      if (scope === "all" || scope === "discovery") state.discovery = undefined;
    },
  };
  if (oauthState) provider.state = () => oauthState;
  return provider;
}

/** Reads the tokens again; the SDK changes them through the provider. */
const tokensOf = (state: OAuthState) => state.tokens;

const scopeOf = (connection: OAuthConnection) => connection.auth.scopes?.join(" ") || undefined;

/**
 * A current access token. Refreshes an expired token, or any token when `refresh` is set.
 * Throws SignInRequired when only a browser sign-in can help.
 */
export async function accessToken(connection: OAuthConnection, refresh = false) {
  const { state } = connection;
  if (!refresh && tokenValid(state.tokens, connection.now())) return state.tokens!.access_token;
  if (!state.tokens?.refresh_token) throw new SignInRequired();
  const provider = clientProvider(connection, state.redirectUri ?? redirectFor(0), () => {
    throw new SignInRequired();
  });
  if (refresh) {
    // A rejected token: drop it so the SDK refreshes instead of reusing it.
    state.tokens = { ...state.tokens, access_token: "", expires_in: 1, obtainedAt: 0 };
  }
  const result = await auth(provider, {
    serverUrl: connection.serverUrl,
    scope: scopeOf(connection),
    fetchFn: connection.fetch,
  });
  // The SDK replaced or removed the tokens while it ran.
  const tokens = tokensOf(state);
  if (result !== "AUTHORIZED" || !tokens?.access_token) throw new SignInRequired();
  return tokens.access_token;
}

/** RFC 9207. The SDK keeps unknown metadata fields. */
const issParameterSupported = z.object({
  authorization_response_iss_parameter_supported: z.literal(true),
});

const tcpAddress = z.object({ port: z.number() });

const callbackQuery = z.object({
  code: z.string().min(1).optional(),
  state: z.string().optional(),
  iss: z.string().optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

export interface LoopbackCallback {
  redirectUri: string;
  /** Resolves with the first callback's query. */
  received: Promise<URLSearchParams>;
  close(): void;
}

/** Listens on 127.0.0.1 for the authorization server's redirect (RFC 8252 loopback). */
async function listenForCallback(port: number): Promise<LoopbackCallback> {
  const received = Promise.withResolvers<URLSearchParams>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== mcpOAuthRedirectPath) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(
      '<!doctype html><title>Substrate</title><body style="font-family:system-ui;padding:3rem"><h1>Sign-in finished</h1><p>You can close this tab and go back to Substrate.</p></body>',
    );
    received.resolve(url.searchParams);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = tcpAddress.safeParse(server.address());
  if (!address.success) throw new Error("The sign-in listener did not start.");
  const actual = address.data.port;
  return {
    redirectUri: redirectFor(actual),
    received: received.promise,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Some providers issue refresh tokens only when asked. */
function withOfflineAccess(url: URL) {
  if (url.hostname === "accounts.google.com") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
  }
  return url;
}

export class SignInFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignInFailed";
  }
}

/**
 * Runs the browser sign-in: authorization code with PKCE on a loopback redirect. Validates the
 * state and, per RFC 9207, the issuer of the response. Updates `connection.state` on success.
 */
export async function signIn(
  connection: OAuthConnection,
  options: {
    openBrowser: (url: string) => void;
    signal: AbortSignal;
    listen?: (port: number) => Promise<LoopbackCallback>;
  },
) {
  const { state } = connection;
  const listen = options.listen ?? listenForCallback;
  const previousPort = state.redirectUri ? Number(new URL(state.redirectUri).port) : 0;
  const callback = connection.auth.callbackPort
    ? await listen(connection.auth.callbackPort).catch(() => {
        throw new SignInFailed(
          `Port ${connection.auth.callbackPort} is busy. Close the program that uses it and try again.`,
        );
      })
    : await listen(previousPort).catch(() => listen(0));
  try {
    // A dynamic registration names one redirect URI. A new port needs a new registration.
    if (state.redirectUri !== callback.redirectUri) state.client = undefined;
    state.tokens = undefined;
    const oauthState = randomBytes(24).toString("base64url");
    const provider = clientProvider(
      connection,
      callback.redirectUri,
      (url) => options.openBrowser(withOfflineAccess(url).toString()),
      oauthState,
    );
    const request = {
      serverUrl: connection.serverUrl,
      scope: scopeOf(connection),
      fetchFn: connection.fetch,
    };
    // AUTHORIZED without a browser: the server issued tokens without user consent.
    if ((await auth(provider, request)) === "AUTHORIZED") {
      state.redirectUri = callback.redirectUri;
      return;
    }
    const cancelled = new Promise<never>((_resolve, reject) => {
      if (options.signal.aborted) reject(new SignInFailed("Sign-in was cancelled."));
      options.signal.addEventListener(
        "abort",
        () => reject(new SignInFailed("Sign-in was cancelled.")),
        {
          once: true,
        },
      );
    });
    const query = callbackQuery.parse(
      Object.fromEntries(await Promise.race([callback.received, cancelled])),
    );
    if (query.state !== oauthState)
      throw new SignInFailed("The sign-in response did not match. Try again.");
    if (query.error)
      throw new SignInFailed(
        query.error_description ?? `The provider refused the sign-in (${query.error}).`,
      );
    const metadata = state.discovery?.authorizationServerMetadata;
    if (query.iss !== undefined && metadata && query.iss !== metadata.issuer)
      throw new SignInFailed("The sign-in came from an unexpected server.");
    if (query.iss === undefined && issParameterSupported.safeParse(metadata).success)
      throw new SignInFailed("The sign-in response did not name its server.");
    if (!query.code) throw new SignInFailed("The provider sent no authorization code.");
    const result = await auth(provider, { ...request, authorizationCode: query.code });
    if (result !== "AUTHORIZED") throw new SignInFailed("The provider did not finish the sign-in.");
    state.redirectUri = callback.redirectUri;
  } finally {
    callback.close();
  }
}
