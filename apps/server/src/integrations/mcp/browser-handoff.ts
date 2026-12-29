import { googleConsent, type GoogleConsent } from "@substrate/contracts/mcp-connections/google";

import type { AuthSession } from "../../shared/scope/types";
import { digest, nonce } from "../../shared/security/oauth";
import type { AuthContext } from "better-auth";
import { z } from "zod";

type Identity = { organizationId: string; userId: string; connectionId: string; sessionId: string };
type Callback = { state: string; code?: string; error?: string; issuer?: string };
type Auth = { $context: Promise<Pick<AuthContext, "internalAdapter">> };
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const stored = z.object({
  google: googleConsent.optional(),
  organizationId: z.string().min(1),
  userId: z.string().min(1),
  connectionId: z.string().min(1),
  sessionId: z.string().min(1),
  sessionTokenHash: z.string().min(1),
  expiresAt: z.number(),
  browserHash: z.string().optional(),
});
type Stored = z.infer<typeof stored>;
export const mcpBrowserCallbackPath = "/api/v1/mcp-connections/oauth/browser-callback";
export const mcpBrowserTicketTTL = 2 * 60_000;
export const mcpBrowserFlowTTL = 10 * 60_000;
export const mcpBrowserCookie = (state: string) => `mcp_oauth_${digest(state)}`;

export function createMcpBrowserHandoff(
  auth: Auth,
  options: {
    apiURL: string;
    authorize(identity: Identity): Promise<void>;
    start(
      identity: Identity & { redirectUri: string; google?: GoogleConsent },
    ): Promise<{ url: string }>;
    complete(input: Identity & Callback & { redirectUri: string }): Promise<void>;
  },
) {
  const redirectUri = new URL(mcpBrowserCallbackPath, options.apiURL).href;
  async function save(kind: string, key: string, value: Stored) {
    const { internalAdapter } = await auth.$context;
    await internalAdapter.createVerificationValue({
      identifier: `mcp-browser:${kind}:${digest(key)}`,
      value: JSON.stringify(value),
      expiresAt: new Date(value.expiresAt),
    });
  }
  async function consume(kind: string, key: string) {
    if (!token.safeParse(key).success) return null;
    const { internalAdapter } = await auth.$context;
    const row = await internalAdapter.consumeVerificationValue(
      `mcp-browser:${kind}:${digest(key)}`,
    );
    if (!row) return null;
    try {
      const value = stored.parse(JSON.parse(row.value));
      return value.expiresAt > Date.now() ? value : null;
    } catch {
      return null;
    }
  }
  async function revalidate(value: Stored) {
    const { internalAdapter } = await auth.$context;
    const sessions = await internalAdapter.listSessions(value.userId);
    const session = sessions.find(
      (candidate) =>
        candidate.id === value.sessionId &&
        new Date(candidate.expiresAt).getTime() > Date.now() &&
        digest(candidate.token) === value.sessionTokenHash,
    );
    if (!session) return false;
    const user = await internalAdapter.findUserById(value.userId);
    if (!user?.emailVerified) return false;
    // The connection repository checks current membership and connection visibility, without
    // transferring the originating desktop session to the external browser.
    await options.authorize(value);
    return true;
  }
  return {
    async create(
      session: AuthSession["session"],
      organizationId: string,
      connectionId: string,
      google?: GoogleConsent,
    ) {
      const ticket = nonce();
      await save("start", ticket, {
        google,
        organizationId,
        connectionId,
        userId: session.userId,
        sessionId: session.id,
        sessionTokenHash: digest(session.token),
        expiresAt: Date.now() + mcpBrowserTicketTTL,
      });
      const url = new URL("/api/v1/mcp-connections/oauth/browser-start", options.apiURL);
      url.searchParams.set("ticket", ticket);
      return { url: url.href };
    },
    async start(ticket: string) {
      const value = await consume("start", ticket);
      if (!value || !(await revalidate(value))) return null;
      const result = await options.start({ ...value, redirectUri });
      const state = new URL(result.url).searchParams.get("state");
      if (!state || !token.safeParse(state).success) return null;
      const browser = nonce();
      await save("callback", state, {
        ...value,
        browserHash: digest(browser),
        expiresAt: Date.now() + mcpBrowserFlowTTL,
      });
      return {
        url: result.url,
        state,
        browser,
        secure: new URL(redirectUri).protocol === "https:",
      };
    },
    async complete(input: Callback, browser: string | undefined) {
      const value = await consume("callback", input.state);
      if (!value || !browser) return false;
      const matchesBrowser = digest(browser) === value.browserHash;
      if (!matchesBrowser || !(await revalidate(value))) return false;
      await options.complete({ ...value, ...input, redirectUri });
      return true;
    },
  };
}
export type McpBrowserHandoff = ReturnType<typeof createMcpBrowserHandoff>;
