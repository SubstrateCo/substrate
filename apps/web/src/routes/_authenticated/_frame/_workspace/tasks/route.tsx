import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageLayout } from "@/components/layout/page-layout";
import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tasks")({
  component: TasksLayout,
});

function TasksLayout() {
  return (
    <AppAvailability app="tasks">
      <PageLayout id="tasks" aria-label="Tasks application" mobileNavigation>
        <Outlet />
      </PageLayout>
    </AppAvailability>
  );
}
