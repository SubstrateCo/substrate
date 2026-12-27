import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, renderHook } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const syncPush = mock(async () => {});
const disablePush = mock(async () => {});
const signOut = mock(async () => ({ error: null }));
await mock.module("@/lib/push/browser", () => ({ syncPush, disablePush }));
await mock.module("@/api/auth/client", () => ({ authClient: { signOut } }));
await mock.module("@/lib/sharing/browser-store", () => ({ clearIncomingShares: async () => {} }));
const { usePushSync } = await import("./use-push-sync");
const { useSignOut } = await import("@/queries/auth/mutations");

test("a failed push sync warns once and the next session can still sync", async () => {
  syncPush.mockRejectedValueOnce(new Error("private endpoint"));
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const hook = renderHook((session: string) => usePushSync("user", session), {
    initialProps: "first",
  });
  try {
    await act(async () => {});
    expect(warn.mock.calls).toEqual([["Could not sync the push subscription."]]);
    await act(async () => hook.rerender("second"));
    expect(syncPush).toHaveBeenCalledWith("user", "second");
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    hook.unmount();
    warn.mockRestore();
  }
});

test("failed push cleanup warns and still signs out and clears private data", async () => {
  disablePush.mockRejectedValueOnce(new Error("private endpoint"));
  const client = new QueryClient();
  client.setQueryData(["private"], "secret");
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const hook = renderHook(() => useSignOut(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    await act(async () => {
      await hook.result.current.mutateAsync();
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(["private"])).toBeUndefined();
    expect(warn.mock.calls).toEqual([["Could not disable push notifications during sign-out."]]);
  } finally {
    hook.unmount();
    client.clear();
    warn.mockRestore();
  }
});
