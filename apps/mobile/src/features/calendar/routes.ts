import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";

/** Events and settings push onto the Calendar stack, so each gets the drill-in and swipe-back. */
export const calendarHref = {
  event: (eventId: string) => `/calendar/event/${eventId}`,
  settings: (link?: GoogleLinkOutcome) =>
    link ? `/calendar/settings?link=${link}` : "/calendar/settings",
};

export const openCalendarEvent = (eventId: string) =>
  router.push(asHref(calendarHref.event(eventId)));
export const openCalendarSettings = () => router.push(asHref(calendarHref.settings()));
