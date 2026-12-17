import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageBody } from "@/components/layout/page-layout";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/_reading")({
  component: OrganizationSettingsLayout,
});

function OrganizationSettingsLayout() {
  return (
    <PageBody width="reading">
      <Outlet />
    </PageBody>
  );
}
