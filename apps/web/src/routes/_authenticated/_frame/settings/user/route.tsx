import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/_frame/settings/user")({
  component: UserSettingsLayout,
});

function UserSettingsLayout() {
  return <Outlet />;
}
