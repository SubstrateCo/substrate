import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, render, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

const { unreadCountsOptions, useOpeningUnread } = await import("./read-state");

const row = (conversationId: string, unreadCount: number, unreadReplyThreadIds: string[] = []) => ({
  conversationId,
  unreadCount,
  unreadReplyThreadIds,
  mentionCount: 0,
  badgeCount: 0,
  firstUnreadMessageId: `first-${unreadCount}`,
});

test("a pane renders no unrelated unread changes and keeps its opening marker through new replies", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = unreadCountsOptions("org").queryKey;
  const chat = row("chat", 1);
  client.setQueryData(key, [chat]);
  let renders = 0;
  function Pane() {
    const opening = useOpeningUnread("org", "chat");
    renders++;
    return (
      <div>
        {opening.messageId}:{opening.unreadReplies.get("root") ?? 0}
      </div>
    );
  }
  const view = render(
    <QueryClientProvider client={client}>
      <Pane />
    </QueryClientProvider>,
  );
  const update = (rows: ReturnType<typeof row>[]) =>
    act(async () => {
      client.setQueryData(key, rows);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  try {
    expect(view.getByText("first-1:0")).toBeTruthy();
    renders = 0;
    for (let i = 1; i <= 5; i++) await update([chat, row("other", i)]);
    const unrelated = renders;
    await update([row("chat", 2, ["root"])]);
    expect(view.getByText("first-1:1")).toBeTruthy();
    expect(unrelated).toBe(0);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("opened threads clear only their own frozen counts within one conversation", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = unreadCountsOptions("org").queryKey;
  const next = row("next", 1, ["root"]);
  client.setQueryData(key, [row("chat", 2, ["root", "other"]), next]);
  const { result, rerender, unmount } = renderHook<
    ReturnType<typeof useOpeningUnread>,
    { id: string; thread?: string }
  >(({ id, thread }) => useOpeningUnread("org", id, thread), {
    initialProps: { id: "chat", thread: "root" },
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    expect([...result.current.unreadReplies]).toEqual([["other", 1]]);
    client.setQueryData(key, [row("chat", 0), next]);
    rerender({ id: "chat" });
    expect([...result.current.unreadReplies]).toEqual([["other", 1]]);
    rerender({ id: "chat", thread: "other" });
    rerender({ id: "chat" });
    expect([...result.current.unreadReplies]).toEqual([]);
    rerender({ id: "next" });
    expect(result.current.messageId).toBe("first-1");
    expect([...result.current.unreadReplies]).toEqual([["root", 1]]);
  } finally {
    unmount();
    client.clear();
  }
});
