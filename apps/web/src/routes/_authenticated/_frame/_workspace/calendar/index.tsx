import { googleLinkOutcomes } from "@substrate/contracts/integrations/google-link";

import { createFileRoute, redirect } from "@tanstack/react-router";

import { calendarSections } from "@/components/calendar/workspace/calendar-sections";
import { CalendarWorkspace } from "@/components/calendar/workspace/calendar-workspace";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { calendarViewModes } from "@/lib/calendar/events/days";
import { preferences } from "@/lib/device-preferences";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/calendar/")({
  component: CalendarRoute,
  validateSearch: z.object({
    section: z.enum(calendarSections).optional().catch(undefined),
    view: z.enum(calendarViewModes).optional(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .catch(undefined),
    eventId: z.uuid().optional().catch(undefined),
    hidden: z.array(z.uuid()).optional().catch(undefined),
    /** How a Google reconnect that returned here ended. */
    link: z.enum(googleLinkOutcomes).optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.section !== "settings" && !search.view)
      throw redirect({
        to: "/calendar",
        search: {
          ...search,
          view:
            preferences.calendarView.read() ??
            (window.matchMedia("(max-width: 767px)").matches ? "agenda" : "week"),
        },
        replace: true,
        resetScroll: false,
      });
  },
});

function CalendarRoute() {
  const { section, view, date, eventId, hidden, link } = Route.useSearch();
  return (
    <AppAvailability app="calendar">
      <CalendarWorkspace
        section={section}
        link={link}
        view={view}
        date={date}
        eventId={eventId}
        hidden={hidden}
      />
    </AppAvailability>
  );
}
