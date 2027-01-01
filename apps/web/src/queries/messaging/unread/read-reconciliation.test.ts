import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { testRealtimeCache } from "../../realtime/test-support";
import { conversationReadOptions, type UnreadRows } from "./read-state";
import { expect, test, vi } from "bun:test";

for (const outcome of [
  "live",
  "live-before-response",
  "live-before-hint",
  "failed",
  "disconnected",
  "timeout",
  "closed",
  "replaced",
  "forced",
] as const)
  test(`initial-sync read receipt reconciles once after ${outcome}`, async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const connection = realtimeHealth.open("org");
    connection.update({ socket: "connected" });
    let fullReads = 0;
    let rowReads = 0;
    const unread = queryKeys.messageUnread("org");
    const loadFull = async () => {
      fullReads++;
      return [];
    };
    const stop = new QueryObserver<UnreadRows>(client, {
      queryKey: unread,
      initialData: [
        {
          conversationId: "conversation",
          unreadCount: 1,
          badgeCount: 1,
          mentionCount: 0,
          firstUnreadMessageId: "message",
          unreadReplyThreadIds: [],
        },
      ],
      staleTime: Infinity,
      queryFn: loadFull,
    }).subscribe(() => {});
    const cache = testRealtimeCache(client, {
      batchMs: 5,
      loadUnread: async () => {
        rowReads++;
        return [];
      },
    });
    const hint = () =>
      cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "messaging",
        scope: "read",
        conversationId: "conversation",
      });
    try {
      await new MutationObserver(
        client,
        conversationReadOptions(
          client,
          "org",
          outcome === "forced" ? false : undefined,
          async () => {
            if (outcome === "live-before-response") await hint();
            return { read: true as const, moved: true, cleared: false };
          },
        ),
      ).mutate({ conversationId: "conversation", messageId: "message" });
      expect(fullReads).toBe(outcome === "forced" ? 1 : 0);
      const live = outcome.startsWith("live");
      if (live) {
        if (outcome === "live") await hint();
        connection.update({ health: "fresh" });
        if (outcome === "live-before-hint") await hint();
      }
      if (outcome === "failed") connection.update({ health: "stale" });
      if (outcome === "disconnected") connection.update({ socket: "disconnected" });
      if (outcome === "closed") connection.close();
      const replacement = outcome === "replaced" ? realtimeHealth.open("org") : undefined;
      replacement?.update({ socket: "connected", health: "fresh" });
      await advanceTimersAsync(300);
      const fallback = ["failed", "disconnected", "timeout", "forced"].includes(outcome);
      expect(fullReads).toBe(fallback ? 1 : 0);
      expect(rowReads).toBe(live ? 1 : 0);
      expect(client.getQueryData<UnreadRows>(unread)?.length).toBe(fallback || live ? 0 : 1);
      replacement?.close();
    } finally {
      connection.close();
      cache.dispose();
      stop();
      client.clear();
      vi.useRealTimers();
    }
  });

test("initial-sync read receipt fallback retains the original viewer and handles refresh failure", async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  client.setQueryData(queryKeys.session, { user: { id: "viewer" } });
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected" });
  const reads = { viewer: 0, next: 0, unread: 0 };
  const loadViewer = async () => {
    reads.viewer++;
    throw new Error("Refresh failed");
  };
  const loadNext = async () => ++reads.next;
  const loadUnread = async () => {
    reads.unread++;
    return [];
  };
  const observers = [
    new QueryObserver(client, {
      queryKey: queryKeys.attention("viewer"),
      initialData: 0,
      staleTime: Infinity,
      retry: false,
      queryFn: loadViewer,
    }).subscribe(() => {}),
    new QueryObserver(client, {
      queryKey: queryKeys.attention("next"),
      initialData: 0,
      staleTime: Infinity,
      queryFn: loadNext,
    }).subscribe(() => {}),
    new QueryObserver(client, {
      queryKey: queryKeys.messageUnread("org"),
      initialData: [],
      staleTime: Infinity,
      queryFn: loadUnread,
    }).subscribe(() => {}),
  ];
  try {
    await new MutationObserver(
      client,
      conversationReadOptions(client, "org", undefined, async () => ({
        read: true as const,
        moved: false,
        cleared: true,
      })),
    ).mutate({ conversationId: "conversation", threadId: "thread", messageId: "message" });
    client.setQueryData(queryKeys.session, { user: { id: "next" } });
    expect(reads).toEqual({ viewer: 0, next: 0, unread: 0 });
    await advanceTimersAsync(250);
    expect(reads).toEqual({ viewer: 1, next: 0, unread: 0 });
    expect(client.getQueryState(queryKeys.attention("viewer"))?.status).toBe("error");
  } finally {
    connection.close();
    for (const stop of observers) stop();
    client.clear();
    vi.useRealTimers();
  }
});
