import { createFileRoute } from "@tanstack/react-router";

import { CalendarWorkspace } from "@/components/calendar/workspace/calendar-workspace";
import { AppAvailability } from "@/components/workspace/app-availability";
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
  }),
});

function CalendarRoute() {
  const { section, view, date, eventId } = Route.useSearch();
  return (
    <AppAvailability app="calendar">
      <CalendarWorkspace section={section} view={view} date={date} eventId={eventId} />
    </AppAvailability>
  );
}
