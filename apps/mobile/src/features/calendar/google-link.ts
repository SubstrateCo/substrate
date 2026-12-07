import {
  googleLinkMobileOutcome,
  googleLinkStartURL,
  mobileLinkScheme,
  type GoogleLinkOutcome,
} from "@substrate/contracts/integrations/google-link";

import { calendarApi } from "./api";
import { apiURL } from "@/api/config";
import * as WebBrowser from "expo-web-browser";

/**
 * Connects or reconnects a Google account for Calendar. A single-use ticket opens Google's consent
 * in an in-app browser session, which closes when Google returns to this app. "dismissed" means
 * the person closed the browser first; nothing changed.
 */
export async function startCalendarGoogleLink(): Promise<GoogleLinkOutcome | "dismissed"> {
  const { ticket } = await calendarApi.googleLinkTicket("mobile");
  const result = await WebBrowser.openAuthSessionAsync(
    googleLinkStartURL(ticket, apiURL),
    `${mobileLinkScheme}calendar`,
  );
  if (result.type !== "success") return "dismissed";
  return googleLinkMobileOutcome("calendar", result.url) ?? "failed";
}
