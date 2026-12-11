import "@/components/test-support";
import { QueryClient, QueryClientProvider, useInfiniteQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { useFirstPageOnLeave } from "./first-page";
import { renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

test("leaving an infinite list trims its cached pages after the view releases its observer", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const queryKey = ["org", "notifications", "groups", "all"];
  client.setQueryData(queryKey, {
    pages: [["first"], ["second"]],
    pageParams: [undefined, "second"],
  });
  const view = renderHook(
    () => {
      useInfiniteQuery({
        queryKey,
        initialPageParam: undefined,
        queryFn: async () => ["first"],
        getNextPageParam: () => undefined,
      });
      useFirstPageOnLeave(queryKey);
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    view.unmount();
    await Promise.resolve();
    expect(client.getQueryData(queryKey)).toEqual({
      pages: [["first"]],
      pageParams: [undefined],
    });
  } finally {
    view.unmount();
    client.clear();
  }
});
