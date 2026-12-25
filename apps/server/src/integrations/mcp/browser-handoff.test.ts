import { AccessDeniedError } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import { createManagedConnectionRoutes } from "../../v1/mcp-connections/routes";
import { createManagedConnectionService } from "../../v1/mcp-connections/service";
import {
  createMcpBrowserHandoff,
  mcpBrowserCallbackPath,
  mcpBrowserCookie,
  mcpBrowserFlowTTL,
  mcpBrowserTicketTTL,
} from "./browser-handoff";
import { ManagedOAuthError } from "./oauth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { randomBytes } from "node:crypto";

const apiURL = "https://api.example.test";
afterEach(() => setSystemTime());

async function fixture() {
  const db = { user: [], session: [], account: [], verification: [] };
  const auth = betterAuth({
    baseURL: apiURL,
    secret: "managed-mcp-handoff-test-secret-32-characters",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
  });
  const context = await auth.$context;
  const user = await context.internalAdapter.createUser(
    {
      name: "Alice",
      email: "alice@example.test",
      emailVerified: true,
    },
    { method: "email-password" },
  );
  const session = await context.internalAdapter.createSession(user.id);
  let member = true;
  type HandoffOptions = Parameters<typeof createMcpBrowserHandoff>[1];
  const completions: Array<Parameters<HandoffOptions["complete"]>[0]> = [];
  const starts: Array<Parameters<HandoffOptions["start"]>[0]> = [];
  const handoff = createMcpBrowserHandoff(auth, {
    apiURL,
    async authorize() {
      if (!member) throw new AccessDeniedError();
    },
    async start(input) {
      starts.push(input);
      const url = new URL("https://provider.example.test/authorize");
      url.searchParams.set("state", randomBytes(32).toString("base64url"));
      url.searchParams.set("redirect_uri", input.redirectUri);
      return { url: url.href };
    },
    async complete(input) {
      if (input.error || !input.code) throw new ManagedOAuthError("invalid_oauth_state");
      completions.push(input);
    },
  });
  const service = createManagedConnectionService({
    // SAFETY: These public routes only use the injected handoff; they never access this database.
    db: {} as Database,
    apiURL,
    mcpBrowserHandoff: handoff,
  });
  // Public browser routes must not touch either database or authenticated scope middleware.
  const unusedScope = () => async () => {
    throw new Error("Public OAuth navigation must not require a browser session");
  };
  const routes = createManagedConnectionRoutes(service, {
    workspace: unusedScope,
    authenticated: unusedScope,
  });
  const created = await handoff.create(session, "organization-a", "connection-a");
  const ticket = new URL(created.url).searchParams.get("ticket")!;
  return {
    db,
    context,
    session,
    handoff,
    routes,
    created,
    ticket,
    completions,
    starts,
    removeMember() {
      member = false;
    },
  };
}

test("external browser completes without the Electron login cookie and gets only a scoped nonce cookie", async () => {
  const f = await fixture();
  const start = await f.routes.request(`/oauth/browser-start?ticket=${f.ticket}`);
  expect(start.status).toBe(302);
  const provider = new URL(start.headers.get("location")!);
  const state = provider.searchParams.get("state")!;
  expect(provider.origin).toBe("https://provider.example.test");
  expect(provider.searchParams.get("redirect_uri")).toBe(`${apiURL}${mcpBrowserCallbackPath}`);
  const cookie = start.headers.get("set-cookie")!;
  expect(cookie).toContain(`Path=${mcpBrowserCallbackPath}`);
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  expect(cookie).toContain("SameSite=Lax");
  expect(cookie).not.toContain(f.session.token);
  expect(cookie).not.toContain("session_token");
  expect(start.headers.get("referrer-policy")).toBe("no-referrer");
  const query = `state=${state}&code=provider-code&redirect=https://evil.example`;
  const callback = await f.routes.request(`/oauth/browser-callback?${query}`, {
    headers: { cookie: cookie.split(";")[0]! },
  });
  expect(callback.status).toBe(200);
  expect(await callback.text()).toContain("return to Substrate");
  expect(callback.headers.get("location")).toBeNull();
  expect(callback.headers.get("cache-control")).toBe("no-store");
  expect(f.completions).toHaveLength(1);
  expect(f.completions[0]).toMatchObject({
    organizationId: "organization-a",
    connectionId: "connection-a",
    userId: f.session.userId,
    sessionId: f.session.id,
    redirectUri: `${apiURL}${mcpBrowserCallbackPath}`,
    code: "provider-code",
  });
  expect(await f.handoff.start(f.ticket)).toBeNull();
  expect(
    await f.handoff.complete({ state, code: "replay" }, cookie.split(";")[0]!.split("=")[1]),
  ).toBe(false);
  expect(f.completions).toHaveLength(1);
});

test("verification records contain neither raw tickets nor desktop session tokens", async () => {
  const f = await fixture();
  const stored = JSON.stringify(f.db.verification);
  expect(stored).not.toContain(f.ticket);
  expect(stored).not.toContain(f.session.token);
});

test("start rejects expired tickets and revoked originating sessions", async () => {
  const expired = await fixture();
  setSystemTime(new Date(Date.now() + mcpBrowserTicketTTL + 1));
  expect(await expired.handoff.start(expired.ticket)).toBeNull();
  expect(expired.starts).toHaveLength(0);
  setSystemTime();
  const revoked = await fixture();
  await revoked.context.internalAdapter.deleteSession(revoked.session.token);
  expect(await revoked.handoff.start(revoked.ticket)).toBeNull();
  expect(revoked.starts).toHaveLength(0);
});

test("callback rejects missing or wrong browser binding and cannot be replayed", async () => {
  for (const browser of [undefined, "wrong-browser"]) {
    const f = await fixture();
    const started = await f.handoff.start(f.ticket);
    if (!started) throw new Error("No browser start");
    expect(await f.handoff.complete({ state: started.state, code: "code" }, browser)).toBe(false);
    expect(await f.handoff.complete({ state: started.state, code: "code" }, started.browser)).toBe(
      false,
    );
    expect(f.completions).toHaveLength(0);
    expect(mcpBrowserCookie(started.state)).not.toContain(started.state);
  }
});

test("callback revalidates membership, session, and expiry after provider consent", async () => {
  for (const change of ["membership", "session", "expiry"] as const) {
    const f = await fixture();
    const started = await f.handoff.start(f.ticket);
    if (!started) throw new Error("No browser start");
    if (change === "membership") f.removeMember();
    if (change === "session") await f.context.internalAdapter.deleteSession(f.session.token);
    if (change === "expiry") setSystemTime(new Date(Date.now() + mcpBrowserFlowTTL + 1));
    const response = await f.routes.request(
      `/oauth/browser-callback?state=${started.state}&code=code`,
      {
        headers: { cookie: `${mcpBrowserCookie(started.state)}=${started.browser}` },
      },
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("failed or expired");
    expect(f.completions).toHaveLength(0);
    setSystemTime();
  }
});

test("provider cancellation returns failure text and no open redirect", async () => {
  const f = await fixture();
  const started = await f.handoff.start(f.ticket);
  if (!started) throw new Error("No browser start");
  const response = await f.routes.request(
    `/oauth/browser-callback?state=${started.state}&error=access_denied`,
    {
      headers: { cookie: `${mcpBrowserCookie(started.state)}=${started.browser}` },
    },
  );
  expect(response.status).toBe(400);
  expect(await response.text()).toContain("failed or expired");
  expect(response.headers.get("location")).toBeNull();
  expect(f.completions).toHaveLength(0);
});
