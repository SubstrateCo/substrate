import "@/components/test-support";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, renderHook } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const syncPush = mock(
  async (_userId: string, _sessionId: string, _options?: { signal: AbortSignal }) => {},
);
const disablePush = mock(async () => {});
const enablePush = mock(async (_userId: string, _publicKey: string) => {});
const signOut = mock(async () => ({ error: null }));
await mock.module("@/lib/push/browser", () => ({ syncPush, disablePush, enablePush }));
await mock.module("@/api/auth/client", () => ({ authClient: { signOut } }));
await mock.module("@/lib/sharing/browser-store", () => ({ clearIncomingShares: async () => {} }));
const { usePushSync } = await import("./use-push-sync");
const { useSignOut } = await import("@/queries/auth/mutations");
const { useSetPush } = await import("@/queries/notifications/push");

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
    expect(syncPush).toHaveBeenCalledWith("user", "second", {
      signal: expect.any(AbortSignal),
    });
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    hook.unmount();
    warn.mockRestore();
  }
});

test("changing accounts and unmounting retire the previous push sync", async () => {
  const firstCall = syncPush.mock.calls.length;
  const hook = renderHook(
    ({ user, session }: { user: string; session: string }) => usePushSync(user, session),
    { initialProps: { user: "first-user", session: "first-session" } },
  );
  const first = syncPush.mock.calls[firstCall]?.[2]?.signal;
  await act(async () => hook.rerender({ user: "next-user", session: "next-session" }));
  const next = syncPush.mock.calls[firstCall + 1]?.[2]?.signal;
  expect(first?.aborted).toBe(true);
  expect(next?.aborted).toBe(false);
  hook.unmount();
  expect(next?.aborted).toBe(true);
});

test("offline push changes fail now rather than replaying for the next account", async () => {
  const before = enablePush.mock.calls.length;
  enablePush.mockRejectedValueOnce(new Error("offline"));
  const client = new QueryClient();
  onlineManager.setOnline(false);
  const hook = renderHook(
    (user: string) => useSetPush(user, { errorMessage: "Could not update push." }),
    {
      initialProps: "first-user",
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    await act(async () => {
      const failure = await hook.result.current
        .mutateAsync({ enabled: true, publicKey: "public-key" })
        .catch((error: Error) => error);
      expect(failure).toEqual(new Error("offline"));
    });
    await act(async () => {
      hook.rerender("next-user");
      onlineManager.setOnline(true);
      await client.resumePausedMutations();
    });
    expect(enablePush.mock.calls.slice(before)).toEqual([["first-user", "public-key"]]);
  } finally {
    onlineManager.setOnline(true);
    hook.unmount();
    client.clear();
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
