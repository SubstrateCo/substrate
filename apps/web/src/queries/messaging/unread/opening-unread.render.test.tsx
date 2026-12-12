import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { unreadCountsOptions, useOpeningUnread } = await import("./read-state");

test("a pane renders no unrelated unread changes and keeps its opening marker through new replies", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = unreadCountsOptions("org").queryKey;
  const row = (
    conversationId: string,
    unreadCount: number,
    unreadReplyThreadIds: string[] = [],
  ) => ({
    conversationId,
    unreadCount,
    unreadReplyThreadIds,
    mentionCount: 0,
    badgeCount: 0,
    firstUnreadMessageId: `first-${unreadCount}`,
  });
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
