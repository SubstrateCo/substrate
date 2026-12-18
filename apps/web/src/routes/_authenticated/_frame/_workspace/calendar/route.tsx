import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageLayout } from "@/components/layout/page-layout";
import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/calendar")({
  component: CalendarLayout,
});

function CalendarLayout() {
  return (
    <AppAvailability app="calendar">
      <PageLayout id="calendar" aria-label="Calendar">
        <Outlet />
      </PageLayout>
    </AppAvailability>
  );
}
