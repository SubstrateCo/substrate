import { createFileRoute } from "@tanstack/react-router";

import { UserDevices } from "@/components/settings/user-devices";

export const Route = createFileRoute("/_authenticated/_frame/settings/user/devices")({
  component: DevicesPage,
});

function DevicesPage() {
  const { session } = Route.useRouteContext();
  return (
    <UserDevices
      userId={session.user.id}
      organizationId={session.session.activeOrganizationId ?? null}
    />
  );
}
