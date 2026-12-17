import { createFileRoute } from "@tanstack/react-router";

import { PageBody } from "@/components/layout/page-layout";
import { ResourcesSettings } from "@/components/organizations/settings/resources-settings";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/conversations")({
  component: Section,
});

function Section() {
  const { organizationSettings } = Route.useRouteContext();
  return (
    <PageBody width="full" scroll="content">
      <ResourcesSettings organizationId={organizationSettings.organizationId} />
    </PageBody>
  );
}
