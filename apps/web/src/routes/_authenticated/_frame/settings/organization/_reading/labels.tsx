import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { createFileRoute } from "@tanstack/react-router";

import { LabelSettings } from "@/components/labels/label-settings";

export const Route = createFileRoute(
  "/_authenticated/_frame/settings/organization/_reading/labels",
)({
  component: Labels,
});

function Labels() {
  const { organizationSettings } = Route.useRouteContext();
  return (
    <LabelSettings
      key={organizationSettings.organizationId}
      organizationId={organizationSettings.organizationId}
      canDelete={organizationSettingsAccess(organizationSettings.role).allowed}
    />
  );
}
