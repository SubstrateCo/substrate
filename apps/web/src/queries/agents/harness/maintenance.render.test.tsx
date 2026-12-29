import type { DeviceOutput } from "@substrate/device-client";

import "@/components/test-support";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "../../keys";
import { useHarnessInstallMutations } from "./install";
import { harnessStatusQueryOptions, useHarnessRecheck } from "./status";
import { installDeviceClientFixture, clearHarnessDeviceFixture } from "@/api/device/test-support";
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

test("a delayed harness recheck rereads the current native snapshot instead of overwriting a newer hint", async () => {
  const client = new QueryClient();
  type Status = DeviceOutput<"harnessStatus">;
  const old: Status = [
    {
      harness: "claude",
      available: false,
      docsUrl: "https://example.com",
      checkedAt: Date.now(),
    },
  ];
  const current = old.map((entry) => ({ ...entry, available: true }));
  const response = Promise.withResolvers<Status>();
  const dispatched = Promise.withResolvers<void>();
  let reads = 0;
  const device = installDeviceClientFixture();
  device.harnessStatus = async ({ refresh }) => {
    reads++;
    if (refresh) {
      dispatched.resolve();
      return response.promise;
    }
    return current;
  };
  const options = harnessStatusQueryOptions("user", "org");
  client.setQueryData(options.queryKey, old);
  const observer = new QueryObserver(client, options);
  const stop = observer.subscribe(() => {});
  const view = renderHook(() => useHarnessRecheck("user", "org"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  let action: Promise<unknown> | undefined;
  try {
    await act(async () => {
      action = view.result.current.mutateAsync();
      await dispatched.promise;
    });
    await act(async () => {
      client.setQueryData(options.queryKey, current);
      response.resolve(old);
      await action;
    });
    expect(observer.getCurrentResult().data).toEqual(current);
    expect(reads).toBe(2);
  } finally {
    response.resolve(old);
    view.unmount();
    stop();
    client.clear();
    clearHarnessDeviceFixture();
  }
});

test("an installed CLI drops pinned model catalogs across this user's workspaces and refreshes detection", async () => {
  const client = new QueryClient();
  const models = [
    queryKeys.harnessModels("user", "org", "claude"),
    queryKeys.harnessModels("user", "other-org", "claude"),
  ];
  const status = [
    queryKeys.harnessStatus("user", "org"),
    queryKeys.harnessStatus("user", "other-org"),
  ];
  const foreign = queryKeys.harnessModels("other-user", "org", "claude");
  for (const key of [...models, ...status, foreign]) client.setQueryData(key, ["cached"]);
  const view = renderHook(() => useHarnessInstallMutations("user", "org"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    await act(() => view.result.current.refreshHarnesses());
    for (const key of models) expect(client.getQueryData(key)).toBeUndefined();
    for (const key of status) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryData(foreign)).toEqual(["cached"]);
  } finally {
    view.unmount();
    client.clear();
  }
});
