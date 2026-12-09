import { ManageBillingCard } from "@/components/billing/manage-billing-card";
import { SettingsPanel } from "@/components/layout/settings-page";

export function OrganizationBilling({ organizationId }: { organizationId: string }) {
  return (
    <SettingsPanel title="Billing" description="Your workspace plan and subscription.">
      <ManageBillingCard organizationId={organizationId} />
    </SettingsPanel>
  );
}
