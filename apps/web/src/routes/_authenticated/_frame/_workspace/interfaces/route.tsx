import { createFileRoute, Outlet } from "@tanstack/react-router";

import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interfaces")({
  component: InterfacesLayout,
});

function InterfacesLayout() {
  return (
    <AppAvailability app="interfaces">
      <Outlet />
    </AppAvailability>
  );
}
