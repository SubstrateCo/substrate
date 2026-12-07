import type { CalendarViewMode } from "@substrate/contracts/calendar/view/days";

import { defineDevicePreference } from "@/features/preferences/device-preference";
import { z } from "zod";

/** Agenda, week or month, kept on this device under the web's key. */
export const calendarView = defineDevicePreference<CalendarViewMode>("substrate:calendar:view", {
  schema: z.enum(["agenda", "week", "month"]),
  fallback: "agenda",
});
