import { createFileRoute } from "@tanstack/react-router";

import { DevicePairingPage } from "@/components/devices/device-pairing";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/devices/pair")({
  validateSearch: z.object({ code: z.string().max(30).optional() }),
  component: PairingPage,
});

function PairingPage() {
  const { session } = Route.useRouteContext();
  const { code } = Route.useSearch();
  return (
    <DevicePairingPage
      userId={session.user.id}
      code={code}
      organizationId={session.session.activeOrganizationId}
    />
  );
}
