import { createFileRoute } from "@tanstack/react-router";

import { ResourcesSettings } from "@/components/organizations/settings/resources-settings";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/conversations")({
  component: Section,
});

function Section() {
  const { organizationSettings } = Route.useRouteContext();
  return <ResourcesSettings organizationId={organizationSettings.organizationId} />;
}
