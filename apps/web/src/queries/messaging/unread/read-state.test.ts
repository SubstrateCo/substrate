import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { testRealtimeCache } from "../../realtime/test-support";
import { expectInvalidates } from "../../test-support";
import { conversationReadOptions, invalidateReadState } from "./read-state";
import type { markConversationRead } from "@/api/messaging/read-state";
import { expect, test, vi } from "bun:test";

const unread = queryKeys.messageUnread("org");
const notifications = queryKeys.notificationUnread("org");
const unrelated = [
  queryKeys.conversations("org"),
  queryKeys.messageUnread("other"),
  queryKeys.notificationUnread("other"),
];

test("a read that moves the unread marker refreshes unread counts, not notifications", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: true, cleared: false }),
    [unread],
    [notifications, ...unrelated],
  ));

test("a read that clears notifications refreshes notifications, not unread counts", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: false, cleared: true }),
    [notifications, queryKeys.notificationGroups("org", "all")],
    [unread, ...unrelated],
  ));

async function readWithEchoFirst(response: "ok" | "lost") {
  vi.useFakeTimers();
  const client = new QueryClient();
  let reads = 0;
  const read = async () => {
    reads++;
    return [];
  };
  const view = new QueryObserver(client, {
    queryKey: unread,
    initialData: [],
    staleTime: Infinity,
    networkMode: "always",
    queryFn: () => read(),
  }).subscribe(() => {});
  const commit = Promise.withResolvers<void>();
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    const marked = new MutationObserver(client, {
      ...conversationReadOptions(client, "org"),
      mutationFn: async () => {
        await commit.promise;
        if (response === "lost") throw new Error("The response was lost after the commit");
        // SAFETY: the read's settle step reads only these fields.
        return { moved: true, cleared: false } as Awaited<ReturnType<typeof markConversationRead>>;
      },
    })
      .mutate({ conversationId: "conversation", messageId: "message", viewing: true })
      .catch(() => {});
    await advanceTimersAsync(0);
    // The server commits the read and sends its echo before the response reaches the client.
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      scope: "read",
    });
    await advanceTimersAsync(25);
    commit.resolve();
    await marked;
    await advanceTimersAsync(25);
    return reads;
  } finally {
    commit.resolve();
    cache.dispose();
    view();
    client.clear();
    vi.useRealTimers();
  }
}

test("a read whose realtime echo arrives before its response reads unread counts once", async () => {
  expect(await readWithEchoFirst("ok")).toBe(1);
});

test("a read whose response is lost after the commit still reads its echo's change once", async () => {
  expect(await readWithEchoFirst("lost")).toBe(1);
});

test("a read that changes nothing refreshes nothing", () =>
  expectInvalidates(
    (client) => invalidateReadState(client, "org", { moved: false, cleared: false }),
    [],
    [unread, notifications, ...unrelated],
  ));
