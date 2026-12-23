import { createFileRoute } from "@tanstack/react-router";

import { OrganizationDetails } from "@/components/organizations/organization-details";

export const Route = createFileRoute("/organizations/$organizationId")({
  component: OrganizationPage,
});

function OrganizationPage() {
  const { organizationId } = Route.useParams();
  return <OrganizationDetails key={organizationId} organizationId={organizationId} />;
}
