import type { BillingView } from "@substrate/contracts/billing";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { act, render, waitFor } = await import("@testing-library/react");
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Navigate: () => <p>Workspace reopened</p>,
}));
await mock.module("@/components/auth/sign-out/sign-out-button", () => ({
  SignOutButton: () => null,
}));
let state: BillingView["state"] = "locked";
const read = mock(async () => ({
  state,
  trialEndsAt: null,
  complimentaryUntil: null,
  lockedAt: null,
  deletionDueAt: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  seats: 1,
  owner: false,
  serverNow: "2026-12-27T00:00:00.000Z",
}));
const billing = await import("@/queries/billing");
const options = billing.billingQueryOptions;
await mock.module("@/queries/billing", () => ({
  ...billing,
  billingQueryOptions: (id: string) => ({
    ...options(id),
    queryFn: read,
    staleTime: Infinity,
  }),
}));
const { BillingLockedScreen } = await import("./billing-locked-screen");

test("a still-visible desktop billing lock refreshes when its window regains focus", async () => {
  const Providers = await appProviders();
  const view = render(
    <Providers>
      <BillingLockedScreen organizationId="org" />
    </Providers>,
  );
  try {
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(await view.findByText(/Ask the workspace owner to subscribe/)).toBeTruthy();
    state = "active";
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await view.findByText("Workspace reopened")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    Providers.client.clear();
  }
});
