import type { AuthSession } from "../shared/scope/types";
import type { AuthSessionAPI } from "./session-api";
import { getSessionCookie } from "better-auth/cookies";

const sweepSize = 5000;

interface Entry {
  cookieHeader: string | null;
  userId?: string;
  organizationId?: string | null;
  until: number;
  session: Promise<AuthSession | null>;
}

/**
 * Keeps each signed session cookie's lookup for at most `ttlMs`, and never past the session's
 * expiry. Better Auth's cookie cache is disabled so revoked sessions cannot authorize its own
 * endpoints. This server-side cache avoids repeated API lookups. Concurrent requests share one
 * lookup. A missing or failed session is not kept. `forget` takes the filters of
 * `changesWorkspace`, so sign-out, revocation and profile hints apply at once.
 */
export function cacheSessions(
  api: AuthSessionAPI,
  options: { ttlMs: number; now?: () => number; maxEntries?: number },
) {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? sweepSize;
  const entries = new Map<string, Entry>();
  const getSession: AuthSessionAPI["getSession"] = (input) => {
    if (input.query.disableCookieCache || maxEntries < 1) return api.getSession(input);
    const cookie = getSessionCookie(input.headers);
    if (!cookie) return api.getSession(input);
    const at = now();
    const kept = entries.get(cookie);
    const cookieHeader = input.headers.get("cookie");
    if (kept && kept.cookieHeader === cookieHeader && kept.until > at) return kept.session;
    if (kept) entries.delete(cookie);
    if (entries.size >= maxEntries) {
      for (const [other, entry] of entries) if (entry.until <= at) entries.delete(other);
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    }
    const entry: Entry = {
      cookieHeader,
      until: at + options.ttlMs,
      session: api.getSession(input),
    };
    entries.set(cookie, entry);
    entry.session.then(
      (session) => {
        if (entries.get(cookie) !== entry) return;
        if (!session || !cookie.startsWith(`${session.session.token}.`)) {
          entries.delete(cookie);
          return;
        }
        entry.userId = session.user.id;
        entry.organizationId = session.session.activeOrganizationId;
        entry.until = Math.min(entry.until, new Date(session.session.expiresAt).getTime());
      },
      () => {
        if (entries.get(cookie) === entry) entries.delete(cookie);
      },
    );
    return entry.session;
  };
  return {
    api: { ...api, getSession },
    forget(filter?: { userId?: string; organizationId?: string }) {
      if (!filter) return entries.clear();
      for (const [key, entry] of entries)
        if (
          entry.userId === undefined ||
          ((filter.userId === undefined || entry.userId === filter.userId) &&
            (filter.organizationId === undefined || entry.organizationId === filter.organizationId))
        )
          entries.delete(key);
    },
  };
}
