import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interfaces")({
  component: InterfacesLayout,
});

function InterfacesLayout() {
  return (
    <AppAvailability app="interfaces">
      <PageLayout id="interfaces" aria-label="Interfaces application">
        <PageContent>
          <PageBody>
            <Outlet />
          </PageBody>
        </PageContent>
      </PageLayout>
    </AppAvailability>
  );
}
