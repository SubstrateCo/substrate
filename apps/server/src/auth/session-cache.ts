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
 * expiry. Better Auth's own 60 s cookie cache is never renewed on API requests, so without this
 * cache almost every request reads the session and its user. Concurrent requests share one
 * lookup. A missing or failed session is not kept. `forget` takes the filters of
 * `changesWorkspace`, so sign-out, revocation and profile hints apply at once.
 */
export function cacheSessions(api: AuthSessionAPI, options: { ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const getSession: AuthSessionAPI["getSession"] = (input) => {
    if (input.query.disableCookieCache) return api.getSession(input);
    const cookie = getSessionCookie(input.headers);
    if (!cookie) return api.getSession(input);
    const at = now();
    const kept = entries.get(cookie);
    const cookieHeader = input.headers.get("cookie");
    // A workspace switch changes the cached-session cookie, not the session token.
    if (kept && kept.cookieHeader === cookieHeader && kept.until > at) return kept.session;
    if (entries.size >= sweepSize)
      for (const [other, entry] of entries) if (entry.until <= at) entries.delete(other);
    const entry: Entry = {
      cookieHeader,
      until: at + options.ttlMs,
      session: api.getSession(input),
    };
    entries.set(cookie, entry);
    entry.session.then(
      (session) => {
        if (entries.get(cookie) !== entry) return;
        // The signed cookie must name the session Better Auth read; otherwise nothing is kept.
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
          // A lookup still in flight may be for anyone: drop it too.
          entry.userId === undefined ||
          ((filter.userId === undefined || entry.userId === filter.userId) &&
            (filter.organizationId === undefined || entry.organizationId === filter.organizationId))
        )
          entries.delete(key);
    },
  };
}
