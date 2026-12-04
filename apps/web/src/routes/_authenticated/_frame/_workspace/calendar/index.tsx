import { createFileRoute, redirect } from "@tanstack/react-router";

import { CalendarWorkspace } from "@/components/calendar/workspace/calendar-workspace";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { preferences } from "@/lib/device-preferences";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/calendar/")({
  component: CalendarRoute,
  validateSearch: z.object({
    section: z.enum(["calendar", "settings"]).optional().catch(undefined),
    view: z.enum(["agenda", "week", "month"]).optional(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .catch(undefined),
    eventId: z.uuid().optional().catch(undefined),
    hidden: z.array(z.uuid()).optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.section !== "settings" && !search.view)
      throw redirect({
        to: "/calendar",
        search: { ...search, view: preferences.calendarView.read() },
        replace: true,
        resetScroll: false,
      });
  },
});

function CalendarRoute() {
  const { section, view, date, eventId, hidden } = Route.useSearch();
  return (
    <AppAvailability app="calendar">
      <CalendarWorkspace
        section={section}
        view={view}
        date={date}
        eventId={eventId}
        hidden={hidden}
      />
    </AppAvailability>
  );
}
