import { createFileRoute } from "@tanstack/react-router";

import { ManagedConversations } from "@/components/organizations/settings/managed-conversations";
import { ManagedResources } from "@/components/organizations/settings/managed-resources";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/conversations")({
  component: Section,
});

function Section() {
  const { organizationSettings } = Route.useRouteContext();
  return (
    <div className="space-y-6">
      <ManagedResources organizationId={organizationSettings.organizationId} />
      <ManagedConversations organizationId={organizationSettings.organizationId} />
    </div>
  );
}
