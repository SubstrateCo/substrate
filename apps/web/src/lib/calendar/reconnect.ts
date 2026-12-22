import type { CalendarAccountView } from "@substrate/contracts/calendar";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

export type AccountAccess = "ok" | "missing_scope" | "lost";

/** Whether Substrate can read an account's calendars, and if not, why. */
export function accountAccess(account: CalendarAccountView): AccountAccess {
  if (!account.hasCalendarAccess) return "missing_scope";
  if (account.calendars.some((calendar) => calendar.syncStatus === "reauth_required"))
    return "lost";
  return "ok";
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
  if (outcome === "failed" || accounts.length === 0) return "failed";
  if (accounts.some((account) => accountAccess(account) !== "ok")) return "still_lost";
  const checking = accounts.some((account) =>
    account.calendars.some((calendar) => calendar.syncing || calendar.syncStatus === "pending"),
  );
  if (
    accounts.some((account) =>
      account.calendars.some((calendar) => calendar.syncStatus === "error"),
    )
  )
    return "failed";
  return checking ? "checking" : "restored";
}
