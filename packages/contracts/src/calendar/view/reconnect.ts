import type { GoogleLinkOutcome } from "../../integrations/google-link.ts";
import type { CalendarAccountView } from "../index.ts";

export type AccountAccess = "ok" | "missing_scope" | "lost";

/** Whether Substrate can read an account's calendars, and if not, why. */
export function accountAccess(account: CalendarAccountView): AccountAccess {
  if (!account.hasCalendarAccess) return "missing_scope";
  if (account.calendars.some((calendar) => calendar.syncStatus === "reauth_required"))
    return "lost";
  return "ok";
}

/** Why an account's calendars stopped, and what reconnecting does, after the latest return. */
export function accountAccessMessage(
  access: AccountAccess,
  provider: string,
  outcome: GoogleLinkOutcome | null,
) {
  if (outcome === "failed")
    return `${provider} didn’t finish connecting, so nothing changed. Reconnect and allow access to your calendars.`;
  if (access === "missing_scope")
    return "This account was linked without calendar access. Reconnect to choose calendars.";
  if (outcome === "connected")
    return `${provider} still isn’t sharing these calendars. Reconnect with this account and allow access to your calendars.`;
  return `${provider} stopped sharing these calendars with Substrate, so they aren’t syncing. Reconnect to resume.`;
}

export type ReconnectResult = "failed" | "checking" | "still_lost" | "restored";

/**
 * What a finished reconnect achieved. Google keeps earlier grants on the stored scope, so only the
 * first sync after the server resumes the calendars shows whether access really came back.
 */
export function reconnectResult(
  outcome: GoogleLinkOutcome,
  accounts: readonly CalendarAccountView[],
): ReconnectResult {
  if (outcome === "failed") return "failed";
  if (accounts.some((account) => accountAccess(account) !== "ok")) return "still_lost";
  const checking = accounts.some((account) =>
    account.calendars.some((calendar) => calendar.syncing || calendar.syncStatus === "pending"),
  );
  return checking ? "checking" : "restored";
}
