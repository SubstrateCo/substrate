import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tables")({
  component: TablesLayout,
});

function TablesLayout() {
  return (
    <AppAvailability app="tables">
      <PageLayout id="tables" aria-label="Tables application">
        <PageContent>
          <Outlet />
        </PageContent>
      </PageLayout>
    </AppAvailability>
  );
}
