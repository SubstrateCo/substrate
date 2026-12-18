import { createFileRoute, redirect } from "@tanstack/react-router";

import { SetupCompleteScreen } from "@/components/onboarding/setup-complete-screen";
import { isMobileBrowser } from "@/lib/browser/platform";
import { isDesktop } from "@/lib/desktop/bridges";
import { desktopReleaseQueryOptions } from "@/queries/desktop/release";
import { requireActiveOrganization } from "@/route-guards/organizations";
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
  loader: async ({ context }) => {
    if (!isMobileBrowser(navigator))
      await context.queryClient.query(desktopReleaseQueryOptions()).catch(() => {
        // Keep the installer's error state and retry action on this page.
      });
  },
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
