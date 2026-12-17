import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageBody } from "@/components/layout/page-layout";

export const Route = createFileRoute("/_authenticated/_frame/settings/user")({
  component: UserSettingsLayout,
});

function UserSettingsLayout() {
  return (
    <PageBody width="reading">
      <Outlet />
    </PageBody>
  );
}
