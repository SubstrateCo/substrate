import type { JsonObject } from "@substrate/contracts/harness-runtime";

import {
  accessToken,
  signIn as browserSignIn,
  SignInRequired,
  signInState,
  type OAuthConnection,
} from "./oauth.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";

/** A minimal MCP authorization server: RFC 9728, RFC 8414, RFC 7591 and PKCE. */
interface FakeServer {
  base: string;
  registrations: { redirect_uris: string[] }[];
  tokenRequests: URLSearchParams[];
  authorizations: URLSearchParams[];
  issuer?: string;
}

let server: Server;
let fake: FakeServer;

beforeEach(async () => {
  const challenges = new Map<string, string>();
  fake = { base: "", registrations: [], tokenRequests: [], authorizations: [] };
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", fake.base);
    const json = (status: number, body: JsonObject) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    let body = "";
    for await (const chunk of request) body += chunk;
    switch (url.pathname) {
      case "/.well-known/oauth-protected-resource/mcp":
        return json(200, { resource: `${fake.base}/mcp`, authorization_servers: [fake.base] });
      case "/.well-known/oauth-authorization-server":
        return json(200, {
          issuer: fake.issuer ?? fake.base,
          authorization_endpoint: `${fake.base}/authorize`,
          token_endpoint: `${fake.base}/token`,
          registration_endpoint: `${fake.base}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          authorization_response_iss_parameter_supported: true,
        });
      case "/register": {
        const metadata = JSON.parse(body);
        fake.registrations.push(metadata);
        return json(201, { ...metadata, client_id: `dynamic-${fake.registrations.length}` });
      }
      case "/authorize":
        challenges.set(url.searchParams.get("state")!, url.searchParams.get("code_challenge")!);
        return response.writeHead(200).end();
      case "/token": {
        const form = new URLSearchParams(body);
        if (request.headers.authorization) form.set("basic", request.headers.authorization);
        fake.tokenRequests.push(form);
        if (form.get("grant_type") === "refresh_token") {
          if (form.get("refresh_token") !== "refresh-1")
            return json(400, { error: "invalid_grant" });
          return json(200, { access_token: "access-2", token_type: "Bearer", expires_in: 3600 });
        }
        const verifier = form.get("code_verifier") ?? "";
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        if (![...challenges.values()].includes(challenge))
          return json(400, { error: "invalid_grant" });
        return json(200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      default:
        return response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: a TCP listener reports an AddressInfo.
  fake.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

let clock = 1_000_000;
const connection = (overrides: Partial<OAuthConnection> = {}): OAuthConnection => ({
  serverUrl: `${fake.base}/mcp`,
  auth: { type: "oauth" },
  state: {},
  now: () => clock,
  ...overrides,
});

/** Plays the user: opens the authorization URL, approves, and follows the redirect. */
function browser(answer: (authorization: URLSearchParams) => Record<string, string>) {
  return (url: string) => {
    const authorization = new URL(url).searchParams;
    fake.authorizations.push(authorization);
    void fetch(url).then(() =>
      fetch(
        `${authorization.get("redirect_uri")}?${new URLSearchParams(answer(authorization)).toString()}`,
      ),
    );
  };
}
const approve = browser((authorization) => ({
  code: "code-1",
  state: authorization.get("state")!,
  iss: fake.base,
}));
const signal = () => AbortSignal.timeout(5000);
const signIn = (
  target: OAuthConnection,
  options: { openBrowser: (url: string) => void; signal: AbortSignal },
) => Effect.runPromise(browserSignIn(target, options), { signal: options.signal });

test("a server with dynamic registration signs in with PKCE and a resource indicator", async () => {
  const target = connection({ auth: { type: "oauth", scopes: ["read", "write"] } });
  await signIn(target, { openBrowser: approve, signal: signal() });
  const [registration] = fake.registrations;
  expect(registration!.redirect_uris[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);
  const authorization = fake.authorizations[0]!;
  expect(authorization.get("client_id")).toBe("dynamic-1");
  expect(authorization.get("code_challenge_method")).toBe("S256");
  expect(authorization.get("resource")).toBe(`${fake.base}/mcp`);
  expect(authorization.get("scope")).toBe("read write");
  expect(fake.tokenRequests[0]?.get("resource")).toBe(`${fake.base}/mcp`);
  expect(target.state.tokens).toMatchObject({
    access_token: "access-1",
    refresh_token: "refresh-1",
  });
  expect(target.state.redirectUri).toBe(registration!.redirect_uris[0]);
  expect(signInState(target.state, clock)).toBe("signed-in");
});

test("a pre-registered client never registers and sends its secret to the token endpoint", async () => {
  const target = connection({
    auth: { type: "oauth", clientId: "my-app" },
    clientSecret: "my-secret",
  });
  await signIn(target, { openBrowser: approve, signal: signal() });
  expect(fake.registrations).toEqual([]);
  expect(fake.authorizations[0]?.get("client_id")).toBe("my-app");
  const token = fake.tokenRequests[0]!;
  const basic = Buffer.from("my-app:my-secret").toString("base64");
  expect(
    token.get("client_secret") === "my-secret" || token.get("basic") === `Basic ${basic}`,
  ).toBe(true);
});

test("a response with another state or issuer is refused", async () => {
  await rejects(
    signIn(connection(), {
      openBrowser: browser(() => ({ code: "code-1", state: "forged", iss: fake.base })),
      signal: signal(),
    }),
    { name: "SignInFailed" },
  );
  await rejects(
    signIn(connection(), {
      openBrowser: browser((authorization) => ({
        code: "code-1",
        state: authorization.get("state")!,
        iss: "https://attacker.example",
      })),
      signal: signal(),
    }),
    { name: "SignInFailed" },
  );
  await rejects(
    signIn(connection(), {
      openBrowser: browser((authorization) => ({
        code: "code-1",
        state: authorization.get("state")!,
      })),
      signal: signal(),
    }),
    { name: "SignInFailed" },
  );
});

test("a cancelled sign-in stops waiting for the browser", async () => {
  const controller = new AbortController();
  let callback = "";
  const pending = signIn(connection(), {
    openBrowser: (url) => {
      callback = new URL(url).searchParams.get("redirect_uri")!;
      controller.abort();
    },
    signal: controller.signal,
  });
  await rejects(pending);
  expect(callback).toStartWith("http://127.0.0.1:");
  await rejects(fetch(callback));
});

test("a cancelled token exchange cannot publish a late sign-in", async () => {
  const exchange = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const controller = new AbortController();
  const target = connection({
    fetch: async (url, init) => {
      if (String(url) !== `${fake.base}/token`) return fetch(url, init);
      exchange.resolve();
      return response.promise;
    },
  });
  const pending = signIn(target, { openBrowser: approve, signal: controller.signal });
  await exchange.promise;
  controller.abort();
  await rejects(pending);
  response.resolve(Response.json({ access_token: "late", token_type: "Bearer" }));
  await Bun.sleep(0);
  expect(signInState(target.state, clock)).toBe("signed-out");
  expect(target.state.redirectUri).toBeUndefined();
});

test("an expired token is refreshed, and a rejected token is refreshed on request", async () => {
  const target = connection();
  await signIn(target, { openBrowser: approve, signal: signal() });
  expect(await accessToken(target)).toBe("access-1");
  expect(fake.tokenRequests).toHaveLength(1);
  clock += 3600 * 1000;
  expect(signInState(target.state, clock)).toBe("signed-in");
  expect(await accessToken(target)).toBe("access-2");
  expect(fake.tokenRequests.at(-1)?.get("grant_type")).toBe("refresh_token");
  expect(fake.tokenRequests.at(-1)?.get("resource")).toBe(`${fake.base}/mcp`);
  const before = fake.tokenRequests.length;
  expect(await accessToken(target, true)).toBe("access-2");
  expect(fake.tokenRequests).toHaveLength(before + 1);
});

test("without a usable refresh token, only a browser sign-in helps", async () => {
  await rejects(accessToken(connection()), SignInRequired);
  const expired = connection({
    state: {
      tokens: { access_token: "old", token_type: "Bearer", expires_in: 60, obtainedAt: 0 },
    },
  });
  expect(signInState(expired.state, clock)).toBe("expired");
  await rejects(accessToken(expired), SignInRequired);
  const revoked = connection({
    state: {
      tokens: {
        access_token: "old",
        refresh_token: "revoked",
        token_type: "Bearer",
        expires_in: 60,
        obtainedAt: 0,
      },
    },
  });
  await rejects(accessToken(revoked), SignInRequired);
  expect(revoked.state.tokens).toBeUndefined();
});
