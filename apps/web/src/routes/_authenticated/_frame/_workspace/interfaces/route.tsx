import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interfaces")({
  component: InterfacesLayout,
});

function InterfacesLayout() {
  return <Outlet />;
}
