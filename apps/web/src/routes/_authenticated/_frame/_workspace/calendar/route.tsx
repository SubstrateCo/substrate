import { createFileRoute, Outlet } from "@tanstack/react-router";

import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/calendar")({
  component: CalendarLayout,
});

function CalendarLayout() {
  return (
    <AppAvailability app="calendar">
      <Outlet />
    </AppAvailability>
  );
}
