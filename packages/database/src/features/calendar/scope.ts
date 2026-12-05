import type { CalendarProvider } from "@substrate/contracts/calendar";
import { hasGoogleProduct } from "@substrate/contracts/integrations/google";

/** Whether a linked account's granted scope lets Substrate read its calendars. */
export function hasCalendarScope(provider: CalendarProvider, scope: string | null) {
  if (provider === "google") return hasGoogleProduct(scope, "calendar");
  const scopes = (scope ?? "").split(/[\s,]+/);
  return scopes.some((value) => value === "Calendars.Read" || value.endsWith("/Calendars.Read"));
}
