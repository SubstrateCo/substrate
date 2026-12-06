import type { Session } from "electron";

/**
 * Image previews stay in the app's HTTP cache for a day (D13). When the session ends or another
 * account signs in, the cache is cleared first, so the next person on this device does not see
 * them. A failed clear is logged and never blocks the sign-out.
 */
export function clearingHttpCache(
  appSession: () => Pick<Session, "clearCache">,
  sessionEnded: () => void | Promise<void>,
) {
  return () => {
    void appSession().clearCache().catch(console.error);
    return sessionEnded();
  };
}
