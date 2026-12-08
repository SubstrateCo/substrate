import { createFileRoute, redirect } from "@tanstack/react-router";

import { BillingLockedScreen } from "@/components/billing/billing-locked-screen";

export const Route = createFileRoute("/_authenticated/_standalone/billing-locked")({
  beforeLoad: ({ context }) => {
    const organizationId = context.session.session.activeOrganizationId;
    if (!organizationId) throw redirect({ to: "/organizations" });
    return { organizationId };
  },
  component: BillingLocked,
});

function BillingLocked() {
  const { organizationId } = Route.useRouteContext();
  return <BillingLockedScreen organizationId={organizationId} />;
}
