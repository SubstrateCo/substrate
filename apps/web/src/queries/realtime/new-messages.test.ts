import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { messagePageOptions } from "../context/links";
import { messagesQueryOptions } from "../messaging/options";
import { testRealtimeCache } from "./test-support";
import type { getMessagePage } from "@/api/context/links";
import type { listMessages, Message } from "@/api/messaging/requests";
import { afterEach, beforeEach, expect, spyOn, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// SAFETY: the cache only reads and appends rows by ID, and reads the body for reference tokens.
const row = (id: string, body = "") => ({ id, body }) as Message;
const ids = (rows: Message[] | undefined) => rows?.map((message) => message.id);

function fixture({ stored, threadId }: { stored: Message[]; threadId?: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fullReads: number[] = [];
  const afterReads: (string | undefined)[] = [];
  const options = messagesQueryOptions("org", "conversation", threadId);
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      fullReads.push(1);
      return stored.slice(-50);
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  // SAFETY: the cache reads only `data.afterMessageId` and the returned rows' IDs.
  const load = (async ({ data }: Parameters<typeof listMessages>[0]) => {
    afterReads.push(data.afterMessageId);
    const index = stored.findIndex((message) => message.id === data.afterMessageId);
    return stored.slice(index + 1).slice(-50);
  }) as typeof listMessages;
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadMessages: load,
  });
  const hint = (messageId: string, appendOnly = true) =>
    cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      scope: appendOnly ? "messages" : undefined,
      messageId,
      threadId: threadId ?? null,
    });
  return {
    client,
    cache,
    observer,
    fullReads,
    afterReads,
    hint,
    async loaded() {
      await observer.refetch();
      fullReads.length = 0;
    },
    close() {
      cache.dispose();
      unsubscribe();
      client.clear();
    },
  };
}

test("a new-message hint reads only the messages after the loaded page", async () => {
  const stored = [row("a"), row("b")];
  const f = fixture({ stored });
  try {
    await f.loaded();
    stored.push(row("c"));
    await f.hint("c");
    await advanceTimersAsync(10);
    expect(f.afterReads).toEqual(["b"]);
    expect(f.fullReads).toEqual([]);
    expect(ids(f.observer.getCurrentResult().data)).toEqual(["a", "b", "c"]);
  } finally {
    f.close();
  }
});

test("inactive patch budget: an append waiting on an earlier read does not start I/O after unmount", async () => {
  const client = new QueryClient();
  const options = messagesQueryOptions("org", "conversation");
  const first = Promise.withResolvers<Message[]>();
  const reads = { append: 0, full: 0 };
  const fresh = [row("a"), row("b"), row("c")];
  const observer = new QueryObserver(client, {
    ...options,
    initialData: [row("a")],
    staleTime: Infinity,
    queryFn: async () => {
      reads.full++;
      return fresh;
    },
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadMessages: async () => {
      reads.append++;
      return first.promise;
    },
  });
  const hint = (messageId: string) =>
    cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      scope: "messages",
      messageId,
      threadId: null,
    });
  let revisitStop: (() => void) | undefined;
  try {
    await hint("b");
    await hint("c");
    expect(reads).toEqual({ append: 1, full: 0 });
    stop();
    first.resolve([row("b")]);
    await advanceTimersAsync(25);
    expect(reads).toEqual({ append: 1, full: 0 });
    expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(true);
    revisitStop = observer.subscribe(() => {});
    await advanceTimersAsync(1);
    expect(reads).toEqual({ append: 1, full: 1 });
    expect(observer.getCurrentResult().data).toEqual(fresh);
  } finally {
    first.resolve([]);
    revisitStop?.();
    stop();
    cache.dispose();
    client.clear();
  }
});

test("a message appended from its hint needs no context request until a context hint names it", async () => {
  const stored = [row("a"), row("b")];
  const f = fixture({ stored });
  const contextReads: string[][] = [];
  // SAFETY: the page reads only `data.messageIds` and returns one row per ID.
  const getPage = (async ({ data }: { data: { messageIds: string[] } }) => {
    contextReads.push(data.messageIds);
    return data.messageIds.map((messageId) => ({
      messageId,
      messaging: [],
      links: [],
      people: [],
      agents: [],
    }));
  }) as typeof getMessagePage;
  const page = (messageIds: string[]) =>
    f.client.query(messagePageOptions("org", "conversation", messageIds, getPage));
  try {
    await f.loaded();
    await page(["a", "b"]);
    stored.push(row("c"), row("d"));
    await f.hint("c");
    await f.cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "context",
      conversationId: "conversation",
      messageId: "d",
    });
    await advanceTimersAsync(10);
    expect(ids(f.observer.getCurrentResult().data)).toEqual(["a", "b", "c", "d"]);
    await page(["a", "b", "c", "d"]);
    expect(contextReads).toEqual([["a", "b"], ["d"]]);
  } finally {
    f.close();
  }
});

test("a reply hint appends to the open thread the same way", async () => {
  const stored = [row("reply-1")];
  const f = fixture({ stored, threadId: "root" });
  try {
    await f.loaded();
    stored.push(row("reply-2"));
    await f.hint("reply-2");
    await advanceTimersAsync(10);
    expect(f.afterReads).toEqual(["reply-1"]);
    expect(ids(f.observer.getCurrentResult().data)).toEqual(["reply-1", "reply-2"]);
  } finally {
    f.close();
  }
});

test("a hint for a message the page already has reads nothing", async () => {
  const stored = [row("a"), row("b")];
  const f = fixture({ stored });
  try {
    await f.loaded();
    await f.hint("b");
    await advanceTimersAsync(10);
    expect(f.afterReads).toEqual([]);
    expect(f.fullReads).toEqual([]);
  } finally {
    f.close();
  }
});

for (const threadId of [undefined, "existing-thread"]) {
  test(`call lifecycle hints refresh an existing ${threadId ? "thread" : "timeline"} row without a new message`, async () => {
    const meeting = {
      id: "call",
      threadId: threadId ?? "call-message",
      scopeThreadId: threadId,
      startedAt: "2026-12-03T10:00:00Z",
      endedAt: null,
      participantCount: 2,
    };
    const stored = [{ ...row("call-message"), meeting }, row("later-message")];
    const f = fixture({ stored, threadId });
    try {
      await f.loaded();
      stored[0] = {
        ...stored[0]!,
        meeting: { ...meeting, endedAt: "2026-12-03T10:05:00Z", participantCount: 0 },
      };
      await f.hint("call-message");
      await advanceTimersAsync(10);
      expect(f.observer.getCurrentResult().data?.[0]?.meeting?.endedAt).toBeNull();
      expect(f.fullReads).toEqual([]);
      await f.hint("call-message", false);
      await advanceTimersAsync(10);
      expect(f.observer.getCurrentResult().data?.[0]?.meeting).toEqual(stored[0].meeting);
      expect(ids(f.observer.getCurrentResult().data)).toEqual(["call-message", "later-message"]);
      expect(f.afterReads).toEqual([]);
      expect(f.fullReads).toHaveLength(1);

      f.fullReads.length = 0;
      await f.cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "meetings",
        conversationId: "conversation",
      });
      await advanceTimersAsync(10);
      expect(f.fullReads).toEqual([]);
      expect(f.afterReads).toEqual([]);
    } finally {
      f.close();
    }
  });
}

test("a full page of newer messages may hide a gap, so the page is read again in full", async () => {
  const stored = [row("a")];
  const f = fixture({ stored });
  try {
    await f.loaded();
    stored.push(...Array.from({ length: 60 }, (_, index) => row(`new-${index}`)));
    await f.hint("new-59");
    await advanceTimersAsync(10);
    expect(f.afterReads).toEqual(["a"]);
    expect(f.fullReads).toHaveLength(1);
    const data = f.observer.getCurrentResult().data;
    expect(data).toHaveLength(50);
    expect(data?.at(-1)?.id).toBe("new-59");
  } finally {
    f.close();
  }
});

test("a page with a read in flight is read again in full after it, not appended to", async () => {
  const stored = [row("a")];
  const f = fixture({ stored });
  try {
    await f.loaded();
    const inflight = f.observer.refetch();
    stored.push(row("b"));
    await f.hint("b");
    await inflight;
    await advanceTimersAsync(10);
    expect(f.afterReads).toEqual([]);
    expect(f.fullReads).toHaveLength(2);
    expect(ids(f.observer.getCurrentResult().data)).toEqual(["a", "b"]);
  } finally {
    f.close();
  }
});

function replyFixture(rootCounts: (number | Promise<number>)[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let timelineReads = 0;
  const targetReads: string[] = [];
  const observer = new QueryObserver(client, {
    ...messagesQueryOptions("org", "conversation"),
    staleTime: Infinity,
    // SAFETY: the cache reads only IDs and reply counts.
    initialData: [{ id: "root", replyCount: 1 } as Message, row("other")],
    queryFn: async () => {
      timelineReads++;
      return [];
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadSummary: async (_organizationId, _conversationId, messageId) => {
      targetReads.push(messageId);
      const replyCount = await (rootCounts.shift() ?? 0);
      return { reactions: [], replyCount, hasLiveReplies: replyCount > 0 };
    },
  });
  const reply = (threadId: string) =>
    cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      scope: "messages",
      messageId: crypto.randomUUID(),
      threadId,
    });
  const rootCount = () =>
    observer.getCurrentResult().data?.find((message) => message.id === "root")?.replyCount;
  return {
    reply,
    rootCount,
    targetReads,
    reads: () => timelineReads,
    close() {
      cache.dispose();
      unsubscribe();
      client.clear();
    },
  };
}

test("a reply hint reads only its root and raises the root's reply count in the timeline", async () => {
  const f = replyFixture([3]);
  try {
    await f.reply("root");
    await advanceTimersAsync(10);
    expect(f.targetReads).toEqual(["root"]);
    expect(f.rootCount()).toBe(3);
    expect(f.reads()).toBe(0);
  } finally {
    f.close();
  }
});

test("a late root read cannot lower the reply count", async () => {
  const older = Promise.withResolvers<number>();
  const f = replyFixture([3, older.promise]);
  try {
    await f.reply("root");
    await advanceTimersAsync(0);
    await f.reply("root");
    await advanceTimersAsync(10);
    expect(f.targetReads).toEqual(["root", "root"]);
    expect(f.rootCount()).toBe(3);
    older.resolve(2);
    await advanceTimersAsync(10);
    expect(f.rootCount()).toBe(3);
    expect(f.reads()).toBe(0);
  } finally {
    older.resolve(2);
    f.close();
  }
});

test("a reply to a root that no loaded page shows reads nothing for the timeline", async () => {
  const f = replyFixture([5]);
  try {
    await f.reply("elsewhere");
    await advanceTimersAsync(10);
    expect(f.targetReads).toEqual([]);
    expect(f.reads()).toBe(0);
    expect(f.rootCount()).toBe(1);
  } finally {
    f.close();
  }
});

type Reactions = Message["reactions"];

function reactionFixture(responses: (() => Promise<Reactions>)[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let pageReads = 0;
  const targetReads: string[] = [];
  const readPage = async () => {
    pageReads++;
    const reactions: Reactions = [];
    // SAFETY: reaction patches read only IDs and reactions.
    return [{ id: "message", reactions } as Message, row("other")];
  };
  const observer = new QueryObserver(client, {
    ...messagesQueryOptions("org", "conversation"),
    staleTime: Infinity,
    queryFn: readPage,
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadSummary: async (_organizationId, _conversationId, messageId) => {
      targetReads.push(messageId);
      return { reactions: await responses.shift()!(), replyCount: 0, hasLiveReplies: false };
    },
  });
  const react = () =>
    cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      scope: "reactions",
      messageId: "message",
      threadId: null,
    });
  const reactions = () =>
    observer.getCurrentResult().data?.find((message) => message.id === "message")?.reactions;
  return {
    client,
    react,
    reactions,
    targetReads,
    loaded: () => advanceTimersAsync(10),
    pageReads: () => pageReads,
    close() {
      cache.dispose();
      unsubscribe();
      client.clear();
    },
  };
}

const thumbs = (count: number): Reactions => [{ emoji: "👍", count, reacted: false }];

test("a reaction patches the one message in its loaded page instead of reading the page", async () => {
  const f = reactionFixture([async () => thumbs(1)]);
  const scans = spyOn(f.client.getQueryCache(), "getAll");
  try {
    await f.loaded();
    scans.mockClear();
    await f.react();
    const initialScans = scans.mock.calls.length;
    await advanceTimersAsync(10);
    expect(f.pageReads()).toBe(1);
    expect(f.targetReads).toEqual(["message"]);
    expect(f.reactions()).toEqual(thumbs(1));
    expect(initialScans).toBeLessThanOrEqual(1);
  } finally {
    scans.mockRestore();
    f.close();
  }
});

test("a failed reaction read falls back to reading the page", async () => {
  const f = reactionFixture([() => Promise.reject(new Error("Unavailable"))]);
  try {
    await f.loaded();
    await f.react();
    await advanceTimersAsync(10);
    expect(f.pageReads()).toBe(2);
  } finally {
    f.close();
  }
});

test("an older reaction response never replaces a newer one", async () => {
  const older = Promise.withResolvers<Reactions>();
  const f = reactionFixture([() => older.promise, async () => thumbs(2)]);
  try {
    await f.loaded();
    await f.react();
    await f.react();
    await advanceTimersAsync(10);
    older.resolve(thumbs(1));
    await advanceTimersAsync(10);
    expect(f.reactions()).toEqual(thumbs(2));
    expect(f.pageReads()).toBe(1);
  } finally {
    f.close();
  }
});

test("appended pages keep the newest page size", async () => {
  const stored = Array.from({ length: 50 }, (_, index) => row(`old-${index}`));
  const f = fixture({ stored });
  try {
    await f.loaded();
    stored.push(row("new"));
    await f.hint("new");
    await advanceTimersAsync(10);
    const data = f.observer.getCurrentResult().data;
    expect(data).toHaveLength(50);
    expect(data?.[0]?.id).toBe("old-1");
    expect(data?.at(-1)?.id).toBe("new");
  } finally {
    f.close();
  }
});
