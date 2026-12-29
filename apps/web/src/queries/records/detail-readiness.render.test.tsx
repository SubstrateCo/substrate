import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { followUpsOptions } from "../contact-records/options";
import { queryKeys } from "../keys";
import { discussionPreviewOptions } from "../messaging/options";
import { useRecordSectionsPending } from "./detail-readiness";
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

function recordClient() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([...queryKeys.related("org", "record"), "links"], {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  client.setQueryData(queryKeys.recordAttachments("org", "record"), []);
  return client;
}

test("record readiness waits for the caller's follow-ups without a second subscription", () => {
  const client = recordClient();
  const key = followUpsOptions("org", "record").queryKey;
  client.setQueryData(key, {
    tasks: [],
    nextAction: null,
    scope: "readable linked open tasks; dueDate is date-only",
  });
  const view = renderHook(
    (followUpsPending: boolean) =>
      useRecordSectionsPending("org", "record", false, true, { followUpsPending }),
    {
      initialProps: true,
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    expect(client.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(0);
    expect(view.result.current).toBe(true);
    view.rerender(false);
    expect(view.result.current).toBe(false);
    view.rerender(true);
    expect(view.result.current).toBe(false);
  } finally {
    view.unmount();
    client.clear();
  }
});

function discussionPanel(enabled: boolean, conversationId: string | null) {
  const client = recordClient();
  client.setQueryData(queryKeys.recordDiscussion("org", "record"), { conversationId });
  const preview = discussionPreviewOptions("org", "discussion").queryKey;
  const response = Promise.withResolvers<never[]>();
  const queryFn = () => response.promise;
  const read = client.query({ queryKey: preview, queryFn });
  const view = renderHook(
    (enabled: boolean) =>
      useRecordSectionsPending("org", "record", false, enabled, { discussion: true }),
    {
      initialProps: enabled,
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  async function finish() {
    await act(async () => {
      response.resolve([]);
      await read;
    });
  }
  function close() {
    response.resolve([]);
    view.unmount();
    client.clear();
  }
  return { client, view, preview, finish, close };
}

test("a hidden panel waits for its existing discussion preview when first enabled", async () => {
  const { view, finish, close } = discussionPanel(false, "discussion");
  try {
    expect(view.result.current).toBe(false);
    view.rerender(true);
    expect(view.result.current).toBe(true);
    await finish();
    view.rerender(true);
    expect(view.result.current).toBe(false);
  } finally {
    close();
  }
});

test("opening a new discussion does not hide an already opened record while its preview loads", async () => {
  const { client, view, preview, finish, close } = discussionPanel(true, null);
  try {
    expect(view.result.current).toBe(false);
    await act(async () => {
      client.setQueryData(queryKeys.recordDiscussion("org", "record"), {
        conversationId: "discussion",
      });
    });
    expect(client.getQueryState(preview)?.status).toBe("pending");
    expect(client.getQueryState(preview)?.fetchStatus).toBe("fetching");
    expect(view.result.current).toBe(false);
    await finish();
    expect(view.result.current).toBe(false);
  } finally {
    close();
  }
});
