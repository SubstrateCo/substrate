import type { Session } from "electron";

/**
 * Image previews stay in the app's HTTP cache for a day (D13), so account changes need clearing.
 */
export function clearingHttpCache(
  appSession: () => Pick<Session, "clearCache">,
  sessionEnded: () => void | Promise<void>,
) {
  return async () => {
    await appSession().clearCache().catch(console.error);
    return sessionEnded();
  };
}
