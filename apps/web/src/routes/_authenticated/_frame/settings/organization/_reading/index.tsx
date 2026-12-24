import { createFileRoute } from "@tanstack/react-router";

import { OrganizationGeneral } from "@/components/organizations/settings/organization-general";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/_reading/")({
  component: Section,
});

function Section() {
  const { organizationSettings, session } = Route.useRouteContext();
  return (
    <OrganizationGeneral
      organizationId={organizationSettings.organizationId}
      userId={session.user.id}
      isOwner={organizationSettings.isOwner}
    />
  );
}
