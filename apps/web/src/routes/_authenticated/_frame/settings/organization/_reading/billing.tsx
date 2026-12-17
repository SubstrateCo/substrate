import { createFileRoute, redirect } from "@tanstack/react-router";

import { OrganizationBilling } from "@/components/organizations/settings/organization-billing";

export const Route = createFileRoute(
  "/_authenticated/_frame/settings/organization/_reading/billing",
)({
  beforeLoad: ({ context }) => {
    if (!context.organizationSettings.isOwner)
      throw redirect({ to: "/settings/organization/apps" });
  },
  component: Section,
});

function Section() {
  const { organizationSettings } = Route.useRouteContext();
  return <OrganizationBilling organizationId={organizationSettings.organizationId} />;
}
