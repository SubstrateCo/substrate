import { createFileRoute, redirect } from "@tanstack/react-router";

import { ManageBillingCard } from "@/components/billing/manage-billing-card";
import { SettingsPanel } from "@/components/layout/settings";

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
  return (
    <SettingsPanel title="Billing" description="Your workspace plan and subscription.">
      <ManageBillingCard organizationId={organizationSettings.organizationId} />
    </SettingsPanel>
  );
}
