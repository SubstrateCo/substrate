import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { ControlTarget } from "@/components/ui/control-target";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/notifications")({
  component: NotificationsLayout,
});

function NotificationsLayout() {
  return (
    <PageLayout id="notifications" aria-label="Inbox">
      <ControlTarget asChild mode="phone">
        <PageContent>
          <Outlet />
        </PageContent>
      </ControlTarget>
    </PageLayout>
  );
}
