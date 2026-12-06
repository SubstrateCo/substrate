import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { messageChangeKey } from "../messaging/messages/mutations";
import { testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const row = (id: string, threadId: string | null = null) => ({ id, threadId });

const views = {
  list: { key: queryKeys.conversationList("org"), data: [] },
  unread: { key: queryKeys.messageUnread("org"), data: [] },
  attention: { key: queryKeys.attention("user"), data: { count: 0 } },
  links: { key: queryKeys.conversationLinks("org", "conversation"), data: [] },
  timeline: { key: queryKeys.messages("org", "conversation"), data: [row("root"), row("other")] },
  thread: { key: queryKeys.messages("org", "conversation", "root"), data: [row("reply", "root")] },
  otherThread: {
    key: queryKeys.messages("org", "conversation", "other"),
    data: [row("other-reply", "other")],
  },
  otherConversation: { key: queryKeys.messages("org", "elsewhere"), data: [row("root")] },
  replyPreview: {
    key: [...queryKeys.messageTargets("org", "conversation"), "reply"],
    data: { root: row("root"), message: row("reply", "root") },
  },
  otherPreview: {
    key: [...queryKeys.messageTargets("org", "conversation"), "other"],
    data: { root: row("other"), message: row("other") },
  },
  search: { key: [...queryKeys.search("org"), "term"], data: [] },
} satisfies Record<string, { key: QueryKey; data: unknown }>;

function mounted() {
  const client = new QueryClient();
  const reads = new Map<string, number>();
  const stops = Object.entries(views).map(([name, { key, data }]) => {
    reads.set(name, 0);
    const read = async () => {
      reads.set(name, reads.get(name)! + 1);
      return data;
    };
    return new QueryObserver(client, {
      queryKey: key,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  const cache = testRealtimeCache(client, { batchMs: 5 });
  return {
    client,
    reads,
    read: () => [...reads].flatMap(([name, count]) => (count ? [name] : [])).toSorted(),
    stale: () =>
      Object.entries(views)
        .flatMap(([name, { key }]) => (client.getQueryState(key)?.isInvalidated ? [name] : []))
        .toSorted(),
    async receive(change: Partial<Extract<RealtimeEvent, { type: "change" }>>) {
      await cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "messaging",
        conversationId: "conversation",
        ...change,
      });
      await advanceTimersAsync(25);
    },
    close() {
      cache.dispose();
      stops.forEach((stop) => stop());
      client.clear();
    },
  };
}

test("an edited reply refreshes its thread, preview, unread and links, not the conversation list", async () => {
  const view = mounted();
  try {
    await view.receive({ scope: "edits", messageId: "reply", threadId: "root" });
    expect(view.read()).toEqual(
      ["attention", "links", "replyPreview", "thread", "unread"].toSorted(),
    );
    // Search excerpts are only marked stale.
    expect(view.stale()).toEqual(["search"]);
  } finally {
    view.close();
  }
});

test("a deleted root refreshes its row and its thread, whose replies it deleted", async () => {
  const view = mounted();
  try {
    await view.receive({ scope: "edits", messageId: "root", threadId: null });
    expect(view.read()).toEqual(
      ["attention", "links", "replyPreview", "thread", "timeline", "unread"].toSorted(),
    );
  } finally {
    view.close();
  }
});

test("a settled root refreshes its row and thread, not unread, links or attention", async () => {
  const view = mounted();
  try {
    await view.receive({ scope: "settles", messageId: "root", threadId: null });
    expect(view.read()).toEqual(["replyPreview", "thread", "timeline"].toSorted());
    expect(view.stale()).toEqual([]);
  } finally {
    view.close();
  }
});

test("the echo of this client's own edit refreshes nothing it already refreshed", async () => {
  const view = mounted();
  try {
    await new MutationObserver(view.client, {
      mutationKey: messageChangeKey("org", "conversation", "edits", "reply"),
      mutationFn: async () => ({ id: "reply" }),
    }).mutate();
    await view.receive({ scope: "edits", messageId: "reply", threadId: "root" });
    expect(view.read()).toEqual(["attention"]);
    // A later edit of the same message, from another device, refreshes as usual.
    await view.receive({ scope: "edits", messageId: "reply", threadId: "root" });
    expect(view.reads.get("thread")).toBe(1);
    expect(view.reads.get("unread")).toBe(1);
  } finally {
    view.close();
  }
});

test("another user's change after an own settle whose echo never came refreshes as usual", async () => {
  const view = mounted();
  try {
    await new MutationObserver(view.client, {
      mutationKey: messageChangeKey("org", "conversation", "settles", "root"),
      mutationFn: async () => ({ id: "root" }),
    }).mutate();
    // The echo was lost; a minute later someone else reopens the root.
    vi.advanceTimersByTime(60_000);
    await view.receive({ scope: "settles", messageId: "root", threadId: null });
    expect(view.read()).toEqual(["replyPreview", "thread", "timeline"].toSorted());
  } finally {
    view.close();
  }
});
