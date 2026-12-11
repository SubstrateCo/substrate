import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "../keys";
import { discussionPreviewOptions } from "../messaging/options";
import { useRecordSectionsPending } from "./detail-readiness";
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

test("opening a new discussion does not hide an already opened record while its preview loads", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([...queryKeys.related("org", "record"), "links"], {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  client.setQueryData(queryKeys.recordAttachments("org", "record"), []);
  client.setQueryData(queryKeys.recordDiscussion("org", "record"), { conversationId: null });
  const preview = discussionPreviewOptions("org", "discussion").queryKey;
  const response = Promise.withResolvers<never[]>();
  const queryFn = () => response.promise;
  const view = renderHook(
    () => useRecordSectionsPending("org", "record", false, true, { discussion: true }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  let read: Promise<unknown> | undefined;
  try {
    expect(view.result.current).toBe(false);
    await act(async () => {
      read = client.query({ queryKey: preview, queryFn });
      client.setQueryData(queryKeys.recordDiscussion("org", "record"), {
        conversationId: "discussion",
      });
    });
    expect(client.getQueryState(preview)?.status).toBe("pending");
    expect(client.getQueryState(preview)?.fetchStatus).toBe("fetching");
    expect(view.result.current).toBe(false);
    await act(async () => {
      response.resolve([]);
      await read;
    });
    expect(view.result.current).toBe(false);
  } finally {
    response.resolve([]);
    view.unmount();
    client.clear();
  }
});
