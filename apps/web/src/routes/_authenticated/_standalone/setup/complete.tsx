import { createFileRoute, redirect } from "@tanstack/react-router";

import { SetupCompleteScreen } from "@/components/onboarding/setup-complete-screen";
import { isDesktop } from "@/lib/desktop/bridges";
import { requireActiveOrganization } from "@/route-guards/organizations";
import { preloadDesktopRelease } from "@/routes/-helpers";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_standalone/setup/complete")({
  validateSearch: z.object({ conversationId: z.uuid().optional() }),
  beforeLoad: async ({ context }) => {
    if (isDesktop()) throw redirect({ to: "/messages" });
    const { organizationId, organization } = await requireActiveOrganization(
      context.queryClient,
      context.session.session.activeOrganizationId,
      { redirectTo: "/onboarding", fresh: true },
    );
    return { organizationId, name: organization.name, role: organization.role };
  },
  loader: preloadDesktopRelease,
  component: SetupComplete,
});

function SetupComplete() {
  const { organizationId, name, role } = Route.useRouteContext();
  return (
    <SetupCompleteScreen
      organizationId={organizationId}
      name={name}
      role={role}
      conversationId={Route.useSearch().conversationId}
    />
  );
}
