import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "../keys";
import { useSearchLauncher } from "./launcher";
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

test("launcher suggestions follow shared cache updates and access removal without creating reads or a second cache", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  client.setQueryData(key, [{ entityId: "project", name: "Before" }]);
  client.setQueryData(queryKeys.projects("other"), [
    { entityId: "private", name: "Other workspace" },
  ]);
  let reads = 0;
  const stop = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "fetch") reads++;
  });
  const view = renderHook(({ organizationId }) => useSearchLauncher(organizationId, "all"), {
    initialProps: { organizationId: "org" },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    expect(view.result.current.map((item) => item.title)).toEqual(["Before"]);
    await act(async () => {
      client.setQueryData(key, [{ entityId: "project", name: "After" }]);
    });
    expect(view.result.current.map((item) => item.title)).toEqual(["After"]);
    await act(async () => {
      await client.invalidateQueries({ queryKey: key, refetchType: "none" });
    });
    expect(view.result.current).toEqual([]);
    await act(async () => {
      client.setQueryData(key, [{ entityId: "project", name: "Authorized" }]);
    });
    expect(view.result.current.map((item) => item.title)).toEqual(["Authorized"]);
    await act(async () => {
      client.removeQueries({ queryKey: key });
    });
    expect(view.result.current).toEqual([]);
    view.rerender({ organizationId: "other" });
    expect(view.result.current.map((item) => item.title)).toEqual(["Other workspace"]);
    expect(reads).toBe(0);
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey),
    ).toEqual([queryKeys.projects("other")]);
  } finally {
    view.unmount();
    stop();
    client.clear();
  }
});
