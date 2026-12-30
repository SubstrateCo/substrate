import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization")({
  beforeLoad: ({ context, location }) => {
    if (!context.activeOrganization) throw redirect({ to: "/organizations" });
    const { organizationId, organization } = context.activeOrganization;
    const access = organizationSettingsAccess(organization.role);
    if (
      !access.allowed &&
      !["/settings/organization/apps", "/settings/organization/labels"].includes(location.pathname)
    )
      throw redirect({ to: "/settings/organization/apps" });
    return {
      organizationSettings: { organizationId, isOwner: access.isOwner, role: organization.role },
    };
  },
});
