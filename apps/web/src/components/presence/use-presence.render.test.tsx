import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "@/queries/keys";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, spyOn, test } from "bun:test";

const subscriptionModule = await import("@/queries/presence/subscription");
const { PresenceContext, useActorPresence } = await import("./use-presence");

function fixture(organizationId = "org-1") {
  const queryClient = new QueryClient();
  const subscription = subscriptionModule.createPresenceSubscription({
    queryClient,
    organizationId,
    schedule: (callback) => callback(),
  });
  subscription.attach({ watchPresence: async () => {} });
  subscription.receive({ type: "ready", version: 1 });

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <PresenceContext.Provider value={{ organizationId, subscription }}>
          {children}
        </PresenceContext.Provider>
      </QueryClientProvider>
    );
  }

  return {
    queryClient,
    subscription,
    Wrapper,
    queryKey: queryKeys.presenceSnapshot(organizationId),
  };
}

const emptyIds: readonly string[] = [];

afterEach(cleanup);

test("useActorPresence([]) registers nothing, attaches no observer, and returns a stable empty object", async () => {
  const f = fixture();
  const registerSpy = spyOn(f.subscription, "register");
  const selectSpy = spyOn(subscriptionModule, "selectActorPresence");

  const view = renderHook(({ ids }: { ids: readonly string[] }) => useActorPresence(ids), {
    wrapper: f.Wrapper,
    initialProps: { ids: emptyIds },
  });

  try {
    const first = view.result.current;
    expect(first).toEqual({});
    expect(registerSpy).toHaveBeenCalledTimes(0);
    expect(
      f.queryClient.getQueryCache().find({ queryKey: f.queryKey })?.getObserversCount() ?? 0,
    ).toBe(0);

    for (let i = 0; i < 10; i++) {
      act(() => {
        f.queryClient.setQueryData(f.queryKey, { alice: i % 2 === 0 ? "active" : "away" });
      });
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(selectSpy).toHaveBeenCalledTimes(0);

    view.rerender({ ids: [] });
    expect(view.result.current).toBe(first);
  } finally {
    view.unmount();
    registerSpy.mockRestore();
    selectSpy.mockRestore();
    f.subscription.dispose();
    f.queryClient.clear();
  }
});

test("useActorPresence subscribes for non-empty actorIds, updates on changes, and detaches when emptied", async () => {
  const f = fixture();
  const registerSpy = spyOn(f.subscription, "register");
  const selectSpy = spyOn(subscriptionModule, "selectActorPresence");

  const view = renderHook(
    ({ ids }: { ids: readonly string[] }) => useActorPresence(ids, "foreground"),
    {
      wrapper: f.Wrapper,
      initialProps: { ids: emptyIds },
    },
  );

  try {
    expect(registerSpy).toHaveBeenCalledTimes(0);
    expect(
      f.queryClient.getQueryCache().find({ queryKey: f.queryKey })?.getObserversCount() ?? 0,
    ).toBe(0);

    view.rerender({ ids: ["alice"] });
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(registerSpy).toHaveBeenCalledWith(["alice"], "foreground");
    expect(f.queryClient.getQueryCache().find({ queryKey: f.queryKey })?.getObserversCount()).toBe(
      1,
    );

    act(() => {
      f.subscription.receive({
        type: "presence",
        version: 1,
        organizationId: "org-1",
        entries: [["alice", "active"]],
      });
    });
    await waitFor(() => {
      expect(view.result.current).toEqual({ alice: "active" });
    });

    act(() => {
      f.subscription.receive({
        type: "presence",
        version: 1,
        organizationId: "org-1",
        entries: [["alice", "away"]],
      });
    });
    await waitFor(() => {
      expect(view.result.current).toEqual({ alice: "away" });
    });

    // Switching back to empty detaches observer and returns stable empty object without further selects.
    view.rerender({ ids: [] });
    expect(view.result.current).toEqual({});
    expect(
      f.queryClient.getQueryCache().find({ queryKey: f.queryKey })?.getObserversCount() ?? 0,
    ).toBe(0);

    selectSpy.mockClear();
    act(() => {
      f.queryClient.setQueryData(f.queryKey, { alice: "active" });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(selectSpy).toHaveBeenCalledTimes(0);
  } finally {
    view.unmount();
    registerSpy.mockRestore();
    selectSpy.mockRestore();
    f.subscription.dispose();
    f.queryClient.clear();
  }
});

test("useActorPresence without PresenceContext returns a stable empty object", () => {
  const queryClient = new QueryClient();
  const view = renderHook(() => useActorPresence(["alice"]), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  try {
    const first = view.result.current;
    expect(first).toEqual({});
    view.rerender();
    expect(view.result.current).toBe(first);
  } finally {
    view.unmount();
    queryClient.clear();
  }
});
