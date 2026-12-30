import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { messagesQueryOptions } from "../options";
import { refreshReplyCount, type MessageLocation } from "./new-messages";
import { createReplyCountPatcher } from "./reply-count-patcher";
import type { Message, loadMessageSummary } from "@/api/messaging/requests";
import { afterEach, beforeEach, expect, spyOn, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const location = { organizationId: "org", conversationId: "conversation", threadId: "root" };
const summary = (replyCount: number) => ({
  replyCount,
  hasLiveReplies: replyCount > 0,
  reactions: [],
});

const row = (id: string, replyCount: number): Message => ({
  id,
  body: id,
  conversationId: "conversation",
  threadId: null,
  authorActorEntityId: "actor",
  authorName: "Alice",
  authorImage: null,
  authorAvatar: null,
  authorProvider: null,
  authorType: "human",
  authorExternal: false,
  originTurnId: null,
  editedAt: null,
  deletedAt: null,
  settledAt: null,
  settledByName: null,
  createdAt: "2026-11-05T12:00:00Z",
  canModify: true,
  attachments: [],
  ...summary(replyCount),
});

function fixture(load: typeof loadMessageSummary, initial = [row("root", 0), row("other", 0)]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const options = messagesQueryOptions("org", "conversation");
  client.setQueryData(options.queryKey, initial);
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => [row("root", 100), row("other", 100)],
  });
  const stop = observer.subscribe(() => {});
  let valid = true;
  let fallbacks = 0;
  const patcher = createReplyCountPatcher({ client, delayMs: 100, load });
  return {
    client,
    options,
    data: () => client.getQueryData(options.queryKey),
    hint: (target: MessageLocation = location) => {
      patcher.patch(target, {
        shouldApply: () => valid,
        fallback: () => {
          fallbacks++;
        },
      });
    },
    fallbacks: () => fallbacks,
    clear: () => {
      valid = false;
      patcher.clear();
    },
    close() {
      patcher.clear();
      stop();
      client.clear();
    },
  };
}

test.each([2, 50])("a duplicate hint searches %i rows once per snapshot", async (size) => {
  let reads = 0;
  let ids = 0;
  const rows = Array.from({ length: size }, (_, i) => {
    const id = i === size - 1 ? "root" : `other-${i}`;
    return {
      ...row(id, 4),
      get id() {
        ids++;
        return id;
      },
    };
  });
  const f = fixture(async () => {
    reads++;
    return summary(4);
  }, rows);
  const scans = spyOn(f.client.getQueryCache(), "findAll");
  const writes = spyOn(f.client, "setQueryData");
  try {
    ids = 0;
    f.hint();
    await advanceTimersAsync(300);
    expect(reads).toBe(1);
    expect(f.fallbacks()).toBe(0);
    expect(writes).not.toHaveBeenCalled();
    expect(scans.mock.calls.length).toBeLessThanOrEqual(2);
    expect(ids).toBeLessThanOrEqual(2 * size);
  } finally {
    scans.mockRestore();
    writes.mockRestore();
    f.close();
  }
});

test("a pending summary preserves a different thread's update on the same page", async () => {
  const waiting = Promise.withResolvers<ReturnType<typeof summary>>();
  const f = fixture(async (_org, _conversation, thread) =>
    thread === "root" ? waiting.promise : summary(7),
  );
  try {
    f.hint();
    f.hint({ ...location, threadId: "other" });
    await advanceTimersAsync(0);
    expect(f.data()?.map((item) => item.replyCount)).toEqual([0, 7]);
    waiting.resolve(summary(3));
    await advanceTimersAsync(300);
    expect(f.data()?.map((item) => item.replyCount)).toEqual([3, 7]);
    expect(f.fallbacks()).toBe(0);
  } finally {
    f.close();
  }
});

test("a root loaded on another page during a summary forces fallback before any write", async () => {
  const waiting = Promise.withResolvers<ReturnType<typeof summary>>();
  let reads = 0;
  const f = fixture(async () => {
    reads++;
    return waiting.promise;
  });
  const older = messagesQueryOptions("org", "conversation", undefined, {
    aroundMessageId: "root",
  });
  f.client.getQueryCache().build(f.client, older);
  try {
    f.hint();
    expect(reads).toBe(1);
    f.client.setQueryData(older.queryKey, [row("root", 2)]);
    waiting.resolve(summary(3));
    await advanceTimersAsync(300);
    expect(f.fallbacks()).toBe(1);
    expect(f.data()?.[0]?.replyCount).toBe(0);
    expect(f.client.getQueryData(older.queryKey)?.[0]?.replyCount).toBe(2);
  } finally {
    f.close();
  }
});

test("an unloaded page blocks a no-op but cannot supply an active root", async () => {
  let reads = 0;
  const f = fixture(async () => summary(++reads), []);
  const older = messagesQueryOptions("org", "conversation", undefined, {
    beforeMessageId: "other",
  });
  try {
    f.hint();
    await advanceTimersAsync(300);
    expect(f.fallbacks()).toBe(0);
    f.client.getQueryCache().build(f.client, older);
    f.hint();
    await advanceTimersAsync(300);
    expect(f.fallbacks()).toBe(1);
    f.client.setQueryData(older.queryKey, [row("root", 0)]);
    f.hint();
    await advanceTimersAsync(300);
    expect(f.fallbacks()).toBe(2);
    expect(reads).toBe(0);
  } finally {
    f.close();
  }
});

test("21 reply hints use two summary reads and preserve the trailing count", async () => {
  const first = Promise.withResolvers<Awaited<ReturnType<typeof loadMessageSummary>>>();
  let reads = 0;
  const f = fixture(async () => {
    reads++;
    return reads === 1 ? first.promise : summary(21);
  });
  try {
    f.hint();
    for (let i = 0; i < 20; i++) f.hint();
    first.resolve(summary(1));
    await advanceTimersAsync(300);
    expect(f.data()?.[0]?.replyCount).toBe(21);
    expect(f.data()?.[0]?.hasLiveReplies).toBe(true);
    expect(reads).toBe(2);
    expect(f.fallbacks()).toBe(0);
  } finally {
    first.resolve(summary(1));
    f.close();
  }
});

test("settled bursts stay bounded per thread and a later hint starts a new read", async () => {
  const reads: string[] = [];
  let count = 1;
  const f = fixture(async (_org, _conversation, thread) => {
    reads.push(thread);
    return summary(count);
  });
  try {
    for (let i = 0; i < 10; i++) {
      f.hint();
      await advanceTimersAsync(0);
      f.hint({ ...location, threadId: "other" });
      await advanceTimersAsync(0);
    }
    count = 10;
    await advanceTimersAsync(300);
    expect(reads.filter((id) => id === "root")).toHaveLength(2);
    expect(reads.filter((id) => id === "other")).toHaveLength(2);
    expect(f.data()?.map((item) => item.replyCount)).toEqual([10, 10]);
    count = 11;
    f.hint();
    await advanceTimersAsync(300);
    expect(reads.filter((id) => id === "root")).toHaveLength(3);
    expect(f.data()?.[0]?.replyCount).toBe(11);
    expect(f.fallbacks()).toBe(0);
  } finally {
    f.close();
  }
});

test("a hint during the trailing request gets another read rather than being swallowed", async () => {
  const trailing = Promise.withResolvers<Awaited<ReturnType<typeof loadMessageSummary>>>();
  let reads = 0;
  const f = fixture(async () => {
    reads++;
    return reads === 2 ? trailing.promise : summary(reads);
  });
  try {
    f.hint();
    f.hint();
    await advanceTimersAsync(100);
    expect(reads).toBe(2);
    f.hint();
    trailing.resolve(summary(2));
    await advanceTimersAsync(300);
    expect(reads).toBe(3);
    expect(f.data()?.[0]?.replyCount).toBe(3);
  } finally {
    trailing.resolve(summary(2));
    f.close();
  }
});

test("a failed trailing summary falls back and the next burst can recover", async () => {
  let reads = 0;
  const f = fixture(async () => {
    if (++reads === 2) throw new Error("Unavailable");
    return summary(reads);
  });
  try {
    f.hint();
    f.hint();
    await advanceTimersAsync(300);
    expect(reads).toBe(2);
    expect(f.fallbacks()).toBe(1);
    expect(f.data()?.[0]?.replyCount).toBe(1);
    f.hint();
    await advanceTimersAsync(300);
    expect(reads).toBe(3);
    expect(f.data()?.[0]?.replyCount).toBe(3);
  } finally {
    f.close();
  }
});

test("access loss cancels queued summaries and rejects the in-flight write", async () => {
  const waiting = Promise.withResolvers<Awaited<ReturnType<typeof loadMessageSummary>>>();
  let reads = 0;
  const f = fixture(async () => {
    reads++;
    return waiting.promise;
  });
  try {
    f.hint();
    f.hint();
    f.clear();
    f.client.removeQueries({ queryKey: f.options.queryKey, exact: true });
    f.client.setQueryData(f.options.queryKey, [row("root", 0)]);
    waiting.resolve(summary(50));
    await advanceTimersAsync(300);
    expect(reads).toBe(1);
    expect(f.data()?.[0]?.replyCount).toBe(0);
    expect(f.fallbacks()).toBe(0);
  } finally {
    waiting.resolve(summary(50));
    f.close();
  }
});

test("a pending summary does not overwrite a replaced history snapshot", async () => {
  const waiting = Promise.withResolvers<Awaited<ReturnType<typeof loadMessageSummary>>>();
  const f = fixture(async () => waiting.promise);
  try {
    const pending = refreshReplyCount(f.client, location, { load: () => waiting.promise });
    f.client.setQueryData(f.options.queryKey, [row("root", 2)]);
    waiting.resolve(summary(50));
    expect(await pending).toBe(false);
    expect(f.data()?.[0]?.replyCount).toBe(2);
  } finally {
    waiting.resolve(summary(50));
    f.close();
  }
});

test("a trailing hint falls back if its root history was invalidated meanwhile", async () => {
  let reads = 0;
  const f = fixture(async () => summary(++reads));
  try {
    f.hint();
    f.hint();
    await advanceTimersAsync(0);
    await f.client.invalidateQueries({
      queryKey: f.options.queryKey,
      exact: true,
      refetchType: "none",
    });
    await advanceTimersAsync(300);
    expect(reads).toBe(1);
    expect(f.fallbacks()).toBe(1);
    expect(f.data()?.[0]?.replyCount).toBe(1);
  } finally {
    f.close();
  }
});

test("identical thread ids in different workspaces keep separate summary reads", async () => {
  const reads: string[] = [];
  const f = fixture(async (org) => {
    reads.push(org);
    return summary(org === "org" ? 4 : 8);
  });
  const options = messagesQueryOptions("other-org", "conversation");
  f.client.setQueryData(options.queryKey, [row("root", 0)]);
  const observer = new QueryObserver(f.client, { ...options, staleTime: Infinity });
  const stop = observer.subscribe(() => {});
  try {
    for (let i = 0; i < 10; i++) {
      f.hint();
      f.hint({ ...location, organizationId: "other-org" });
    }
    await advanceTimersAsync(300);
    expect(reads.filter((org) => org === "org")).toHaveLength(2);
    expect(reads.filter((org) => org === "other-org")).toHaveLength(2);
    expect(f.data()?.[0]?.replyCount).toBe(4);
    expect(f.client.getQueryData(options.queryKey)?.[0]?.replyCount).toBe(8);
    expect(f.fallbacks()).toBe(0);
  } finally {
    stop();
    f.close();
  }
});

test("clearing a burst lets a new generation read without the old response taking over", async () => {
  const client = new QueryClient();
  const options = messagesQueryOptions("org", "conversation");
  client.setQueryData(options.queryKey, [row("root", 0)]);
  const observer = new QueryObserver(client, { ...options, staleTime: Infinity });
  const stop = observer.subscribe(() => {});
  const old = Promise.withResolvers<Awaited<ReturnType<typeof loadMessageSummary>>>();
  let reads = 0;
  let fallbacks = 0;
  const patcher = createReplyCountPatcher({
    client,
    delayMs: 100,
    load: async () => {
      reads++;
      return reads === 1 ? old.promise : summary(2);
    },
  });
  const read = { shouldApply: () => true, fallback: () => fallbacks++ };
  try {
    patcher.patch(location, read);
    patcher.patch(location, read);
    patcher.clear();
    patcher.patch(location, read);
    await advanceTimersAsync(0);
    old.resolve(summary(50));
    await advanceTimersAsync(300);
    expect(reads).toBe(2);
    expect(client.getQueryData(options.queryKey)?.[0]?.replyCount).toBe(2);
    expect(fallbacks).toBe(0);
  } finally {
    old.resolve(summary(50));
    patcher.clear();
    stop();
    client.clear();
  }
});
