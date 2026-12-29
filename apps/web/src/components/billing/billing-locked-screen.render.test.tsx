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
  billingSetUp: state === "active",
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
  state = "locked";
  read.mockClear();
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

test("cached active billing cannot reopen a locked workspace until a fresh read succeeds", async () => {
  const Providers = await appProviders();
  const { queryKey } = options("org");
  state = "active";
  Providers.client.setQueryData(queryKey, await read());
  const refresh = Promise.withResolvers<never>();
  read.mockImplementationOnce(() => refresh.promise);
  const view = render(
    <Providers>
      <BillingLockedScreen organizationId="org" />
    </Providers>,
  );
  try {
    expect(view.queryByText("Workspace reopened")).toBeNull();
    await act(async () => {
      refresh.reject(new Error("Offline"));
    });
    expect(await view.findByText("Couldn’t load the workspace’s billing")).toBeTruthy();
    expect(view.queryByText("Workspace reopened")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await view.findByText("Workspace reopened")).toBeTruthy();
  } finally {
    view.unmount();
    Providers.client.clear();
  }
});
