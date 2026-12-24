import { createFileRoute, Outlet } from "@tanstack/react-router";

import { AppAvailability } from "@/components/workspace/apps/app-availability";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tables")({
  component: TablesLayout,
});

function TablesLayout() {
  return (
    <AppAvailability app="tables">
      <Outlet />
    </AppAvailability>
  );
}
