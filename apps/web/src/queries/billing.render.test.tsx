import "@/components/test-support";
import type { BillingView } from "@substrate/contracts/billing";

import { QueryClient, QueryClientProvider, focusManager, useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { billingQueryOptions } from "./billing";
import { queryDefaults } from "./defaults";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

test("billing rereads on payment return even while the mounted result is fresh", async () => {
  const client = new QueryClient({ defaultOptions: { queries: queryDefaults } });
  let paid = false;
  const read = mock(async (): Promise<BillingView> => ({
    state: paid ? "active" : "locked",
    billingSetUp: paid,
    trialEndsAt: null,
    complimentaryUntil: null,
    lockedAt: null,
    deletionDueAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    seats: 1,
    owner: true,
    serverNow: "2026-12-27T00:00:00.000Z",
  }));
  const view = renderHook(
    () => useQuery({ ...billingQueryOptions("org"), queryFn: read, staleTime: Infinity }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    await waitFor(() => expect(view.result.current.data?.state).toBe("locked"));
    act(() => focusManager.setFocused(false));
    paid = true;
    act(() => focusManager.setFocused(true));
    await waitFor(() => expect(view.result.current.data?.state).toBe("active"));
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  }
});
