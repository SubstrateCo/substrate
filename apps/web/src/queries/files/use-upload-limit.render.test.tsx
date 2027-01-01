import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "../keys";
import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { useUploadLimit } = await import("./use-attachment-uploads");

test("upload limits follow the workspace owner without rendering for unrelated changes or equivalent limits", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = queryKeys.organizationSummary("org");
  let fetches = 0;
  const stopCounting = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "fetch") fetches++;
  });
  let workspace = {
    name: "Workspace",
    billing: { state: "trial" },
  };
  client.setQueryData(key, workspace);
  const read = mock(async () => workspace);
  const owner = new QueryObserver(client, {
    queryKey: key,
    queryFn: read,
    staleTime: Infinity,
  });
  const stop = owner.subscribe(() => {});
  let renders = 0;
  const view = renderHook(
    () => {
      renders++;
      return useUploadLimit("org");
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const refresh = async (next: typeof workspace) => {
    workspace = next;
    await act(async () => {
      await owner.refetch();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  try {
    expect(view.result.current).toEqual({ bytes: 100 * 1024 ** 2, label: "100 MiB" });
    expect(read).not.toHaveBeenCalled();
    renders = 0;
    await refresh({ ...workspace, name: "Renamed workspace" });
    expect(view.result.current).toEqual({ bytes: 100 * 1024 ** 2, label: "100 MiB" });
    const unrelated = renders;
    renders = 0;
    await refresh({ ...workspace, billing: { state: "active" } });
    expect(view.result.current).toEqual({ bytes: 1024 ** 3, label: "1 GiB" });
    const upgrade = renders;
    renders = 0;
    await refresh({ ...workspace, billing: { state: "past_due" } });
    expect(view.result.current).toEqual({ bytes: 1024 ** 3, label: "1 GiB" });
    const equivalent = renders;
    renders = 0;
    await refresh({ ...workspace, billing: { state: "locked" } });
    expect(view.result.current).toEqual({ bytes: 0, label: "0 bytes" });
    const locked = renders;
    expect(read).toHaveBeenCalledTimes(4);
    expect(fetches).toBe(4);
    expect({ unrelated, upgrade, equivalent, locked }).toEqual({
      unrelated: 0,
      upgrade: 1,
      equivalent: 0,
      locked: 1,
    });
  } finally {
    view.unmount();
    stop();
    stopCounting();
    client.clear();
  }
});

test("missing workspace data keeps the trial fallback and cached access errors do not start a read", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = queryKeys.organizationSummary("org");
  let reads = 0;
  const stop = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "fetch") reads++;
  });
  const view = renderHook(() => useUploadLimit("org"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    expect(view.result.current).toEqual({ bytes: 100 * 1024 ** 2, label: "100 MiB" });
    await act(async () => {
      client.setQueryData(key, { billing: { state: "active" } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const denied = new ApiError("FORBIDDEN", "Access denied.", 403);
    await act(async () => {
      client.getQueryCache().find({ queryKey: key, exact: true })!.setState({
        status: "error",
        error: denied,
      });
      await client.invalidateQueries({ queryKey: key, exact: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.result.current).toEqual({ bytes: 1024 ** 3, label: "1 GiB" });
    expect(client.getQueryState(key)?.error).toBe(denied);
    expect(reads).toBe(0);
  } finally {
    view.unmount();
    stop();
    client.clear();
  }
});
