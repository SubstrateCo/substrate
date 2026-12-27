import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import type { unreadCounts } from "../messaging/unread/read-state";
import { testChange, testRealtimeCache } from "./test-support";
import type { listConversations } from "@/api/messaging/requests";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** The messaging views one person can have open while someone joins public channel `c`. */
const views = {
  list: { queryKey: queryKeys.conversationList("org"), data: [] },
  unread: { queryKey: queryKeys.messageUnread("org"), data: [] },
  history: { queryKey: [...queryKeys.messages("org", "c"), {}], data: [{ id: "m" }] },
  otherHistory: { queryKey: [...queryKeys.messages("org", "d"), {}], data: [{ id: "n" }] },
  members: { queryKey: queryKeys.conversationMembers("org", "c"), data: [] },
  context: { queryKey: queryKeys.messagePage("org", "c", ["m"]), data: [] },
  preview: {
    queryKey: [...queryKeys.messageTargets("org", "c"), "m"],
    data: { root: { id: "m" }, message: { id: "m" } },
  },
  following: { queryKey: queryKeys.threadFollowing("org", "c", "m"), data: {} },
  sections: { queryKey: queryKeys.sidebarSections("org"), data: [] },
  attention: { queryKey: queryKeys.attention("user"), data: {} },
} satisfies Record<string, { queryKey: QueryKey; data: unknown }>;

const privateViews = [
  "history",
  "otherHistory",
  "members",
  "context",
  "preview",
  "following",
] as const;

async function readsAfter(events: Parameters<typeof testChange>[0][], revoked = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reads = new Map<string, number>([
    ["listRow", 0],
    ["unreadRow", 0],
  ]);
  const stops = Object.entries(views).map(([name, { queryKey, data }]) => {
    reads.set(name, 0);
    const read = async () => {
      reads.set(name, reads.get(name)! + 1);
      if (revoked && privateViews.some((view) => view === name))
        throw Object.assign(new Error("Access denied"), { status: 403 });
      if (revoked) return [];
      return data;
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  const loadConversations: typeof listConversations = async () => {
    reads.set("listRow", reads.get("listRow")! + 1);
    return [];
  };
  const loadUnread: typeof unreadCounts = async () => {
    reads.set("unreadRow", reads.get("unreadRow")! + 1);
    return [];
  };
  const cache = testRealtimeCache(client, { batchMs: 5, loadConversations, loadUnread });
  try {
    for (const event of events) await cache.receive(testChange(event));
    await advanceTimersAsync(20);
    if (revoked)
      for (const name of privateViews)
        expect(client.getQueryData(views[name].queryKey)).toBeUndefined();
    return Object.fromEntries([...reads].filter(([, count]) => count > 0));
  } finally {
    cache.dispose();
    stops.forEach((stop) => stop());
    client.clear();
  }
}

const members = { domain: "messaging", scope: "members", conversationId: "c" } as const;

test("a member add in a public channel refreshes only what each role shows", async () => {
  expect(await readsAfter([{ domain: "messaging", conversationId: "c" }])).toEqual({
    list: 1,
    unread: 1,
    history: 1,
    members: 1,
    context: 1,
    preview: 1,
    following: 1,
    sections: 1,
    attention: 1,
  });
  expect(await readsAfter([members])).toEqual({ listRow: 1, members: 1, context: 1 });
  expect(
    await readsAfter([members, { domain: "messaging", scope: "read", conversationId: "c" }]),
  ).toEqual({ listRow: 1, unreadRow: 1, members: 1, context: 1 });
});

test("a person removed from a channel still clears every messaging view", async () => {
  const reads = await readsAfter([members, { domain: "messaging" }], true);
  expect(reads).toMatchObject({ unread: 1, history: 1, otherHistory: 1, members: 1, attention: 1 });
});

test("a deleted conversation's readers drop only what they show of it", async () => {
  const before = await readsAfter([{ domain: "messaging" }]);
  expect(before).toMatchObject({ unread: 1, otherHistory: 1, following: 1, attention: 1 });
  expect(
    await readsAfter([{ domain: "messaging", scope: "removed", conversationId: "c" }]),
  ).toEqual({ listRow: 1, unreadRow: 1, history: 1, members: 1, context: 1, preview: 1 });
});
