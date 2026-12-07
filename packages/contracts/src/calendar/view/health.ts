import type { CalendarSettingsView } from "@substrate/contracts/calendar";

import { syncErrorLabel } from "./labels";

export type CalendarHealth = { message: string; action: string };

/** The one sync problem the calendar view warns about, most urgent first. */
export function calendarHealth(
  settings: CalendarSettingsView | undefined,
  accessRequired: boolean,
): CalendarHealth | null {
  const accounts = settings?.accounts ?? [];
  const needsReconnect =
    accessRequired ||
    accounts.some(
      (account) =>
        (!account.hasCalendarAccess && account.calendars.length > 0) ||
        account.calendars.some((calendar) => calendar.syncStatus === "reauth_required"),
    );
  if (needsReconnect)
    return {
      message: "A calendar needs to be reconnected. Its events may be out of date.",
      action: "Reconnect calendar",
    };
  const failing = accounts.flatMap((account) =>
    account.calendars.filter((calendar) => calendar.syncStatus === "error" && !calendar.syncing),
  );
  const first = failing.at(0);
  if (!first) return null;
  return {
    message:
      failing.length === 1
        ? `${first.name} couldn’t sync. ${syncErrorLabel(first.syncErrorCode, first.provider)} Substrate will try again.`
        : `${failing.length} calendars couldn’t sync. Substrate will try again.`,
    action: "View sync status",
  };
}
