import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { testRealtimeCache } from "../../realtime/test-support";
import { reactionTargets } from "../../targets";
import { patchMessageReactions, reactionMutationOptions } from "./reactions";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const toggled = { active: true, reactions: [{ emoji: "👍", count: 1, reacted: true }] };

test("a summary started before a toggle cannot undo the reconciled timeline", async () => {
  const client = new QueryClient();
  const key = queryKeys.messages("org", "conversation");
  const fresh = [{ id: "root", reactions: toggled.reactions }];
  const none: typeof toggled.reactions = [];
  const readTimeline = async () => fresh;
  const unsubscribe = new QueryObserver(client, {
    queryKey: key,
    initialData: [{ id: "root", reactions: none }],
    staleTime: Infinity,
    queryFn: readTimeline,
  }).subscribe(() => {});
  const pending = Promise.withResolvers<void>();
  try {
    const summary = patchMessageReactions(
      client,
      {
        organizationId: "org",
        conversationId: "conversation",
        messageId: "root",
      },
      reactionTargets("org", "conversation", { messageId: "root" }).filter(
        (t) => t.withReactionMessage,
      ),
      {
        load: async () => {
          await pending.promise;
          return { reactions: [], replyCount: 0, hasLiveReplies: false };
        },
      },
    );
    await reactionMutationOptions(client, "org", "conversation", "root").onSuccess(toggled);
    expect(client.getQueryData(key)).toEqual(fresh);
    pending.resolve();
    await summary;
    expect(client.getQueryData(key)).toEqual(fresh);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a settled toggle locates history once and checks the remaining targets once", async () => {
  const client = new QueryClient();
  const key = queryKeys.messages("org", "conversation");
  client.setQueryData(key, [{ id: "root", reactions: [] }]);
  const scans = vi.spyOn(client.getQueryCache(), "getAll");
  try {
    await reactionMutationOptions(client, "org", "conversation", "root").onSuccess(toggled);
    expect(client.getQueryData(key)).toEqual([{ id: "root", reactions: toggled.reactions }]);
    expect(scans.mock.calls.length).toBeLessThanOrEqual(2);
  } finally {
    scans.mockRestore();
    client.clear();
  }
});

for (const messageId of ["root", "reply"]) {
  test(`an own reaction on ${messageId} writes the returned reactions into the pages showing it`, async () => {
    const client = new QueryClient();
    const none: typeof toggled.reactions = [];
    const row = (id: string) => ({ id, reactions: none });
    const entries = {
      timeline: { key: queryKeys.messages("org", "conversation"), data: [row("root")] },
      thread: { key: queryKeys.messages("org", "conversation", "root"), data: [row("reply")] },
      otherThread: {
        key: queryKeys.messages("org", "conversation", "other"),
        data: [row("unrelated")],
      },
      preview: {
        key: [...queryKeys.messageTargets("org", "conversation"), messageId],
        data: { root: row("root"), message: row(messageId) },
      },
      reactors: {
        key: [...queryKeys.messageReactions("org", "conversation", messageId), null],
        data: { count: 0 },
      },
    };
    const reads: Record<string, number> = {};
    const unsubscribes = Object.entries(entries).map(([name, { key, data }]) => {
      reads[name] = 0;
      const read = async () => {
        reads[name]!++;
        return data;
      };
      return new QueryObserver(client, {
        queryKey: key,
        initialData: data,
        staleTime: Infinity,
        queryFn: () => read(),
      }).subscribe(() => {});
    });
    try {
      await reactionMutationOptions(client, "org", "conversation", messageId).onSuccess(toggled);
      expect(reads).toEqual({ timeline: 0, thread: 0, otherThread: 0, preview: 1, reactors: 1 });
      const shown = client.getQueryData<{ id: string; reactions: unknown[] }[]>(
        messageId === "root" ? entries.timeline.key : entries.thread.key,
      );
      expect(shown).toEqual([{ id: messageId, reactions: toggled.reactions }]);
      expect(client.getQueryData(entries.otherThread.key)).toEqual(entries.otherThread.data);
    } finally {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      client.clear();
    }
  });
}

for (const messageId of ["root", "reply"]) {
  test(`realtime reaction on ${messageId} refreshes only pages and previews displaying it`, async () => {
    const client = new QueryClient();
    let reactionCount = 0;
    const row = (id: string) => ({ id, reactionCount: id === messageId ? reactionCount : 0 });
    const entries = {
      timeline: { key: queryKeys.messages("org", "conversation"), data: () => [row("root")] },
      thread: {
        key: queryKeys.messages("org", "conversation", "root"),
        data: () => [row("reply")],
      },
      older: {
        key: [...queryKeys.messages("org", "conversation", "root"), { before: "reply" }],
        data: () => [row("older")],
      },
      otherThread: {
        key: queryKeys.messages("org", "conversation", "other"),
        data: () => [row("unrelated")],
      },
      rootPreview: {
        key: [...queryKeys.messageTargets("org", "conversation"), "root"],
        data: () => ({ root: row("root"), message: row("root") }),
      },
      replyPreview: {
        key: [...queryKeys.messageTargets("org", "conversation"), "reply"],
        data: () => ({ root: row("root"), message: row("reply") }),
      },
      otherPreview: {
        key: [...queryKeys.messageTargets("org", "conversation"), "unrelated"],
        data: () => ({ root: row("other"), message: row("unrelated") }),
      },
      reactors: {
        key: [...queryKeys.messageReactions("org", "conversation", messageId), null],
        data: () => ({ count: reactionCount }),
      },
      otherReactors: {
        key: [...queryKeys.messageReactions("org", "conversation", "unrelated"), null],
        data: () => ({ count: 0 }),
      },
      foreign: {
        key: queryKeys.messages("foreign", "conversation"),
        data: () => [{ id: messageId, reactionCount: 0 }],
      },
    };
    const reads: Record<string, number> = {};
    const observers = Object.entries(entries).map(([name, { key, data }]) => {
      let count = 0;
      reads[name] = count;
      const read = async () => {
        reads[name] = ++count;
        return data();
      };
      return new QueryObserver(client, {
        queryKey: key,
        initialData: data(),
        staleTime: Infinity,
        queryFn: () => read(),
      });
    });
    const unsubscribes = observers.map((observer) => observer.subscribe(() => {}));
    const cache = testRealtimeCache(client, { batchMs: 5 });
    try {
      reactionCount++;
      await cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        domain: "messaging",
        organizationId: "org",
        conversationId: "conversation",
        scope: "reactions",
        messageId,
        threadId: messageId === "root" ? null : "root",
      });
      await advanceTimersAsync(25);
      expect(reads).toEqual({
        timeline: messageId === "root" ? 1 : 0,
        thread: messageId === "reply" ? 1 : 0,
        older: 0,
        otherThread: 0,
        rootPreview: messageId === "root" ? 1 : 0,
        replyPreview: 1,
        otherPreview: 0,
        reactors: 1,
        otherReactors: 0,
        foreign: 0,
      });
      for (const { key, data } of Object.values(entries))
        expect(client.getQueryData(key)).toEqual(data());
    } finally {
      cache.dispose();
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      client.clear();
    }
  });
}

for (const source of ["local", "realtime"] as const) {
  test(`${source} reactions recheck an in-flight page even when its cached snapshot lacks the message`, async () => {
    const client = new QueryClient();
    const first = Promise.withResolvers<{ id: string; reactionCount: number }[]>();
    let reads = 0;
    const fresh = [{ id: "new", reactionCount: 1 }];
    const key = queryKeys.messages("org", "conversation");
    const read = async () => (++reads === 1 ? first.promise : fresh);
    const observer = new QueryObserver(client, {
      queryKey: key,
      initialData: [{ id: "old", reactionCount: 0 }],
      staleTime: Infinity,
      queryFn: () => read(),
    });
    const unsubscribe = observer.subscribe(() => {});
    const cache = testRealtimeCache(client, { batchMs: 5 });
    try {
      const reading = observer.refetch();
      if (source === "local")
        await reactionMutationOptions(client, "org", "conversation", "new").onSuccess(toggled);
      else {
        await cache.receive({
          version: 1,
          type: "change",
          id: crypto.randomUUID(),
          domain: "messaging",
          organizationId: "org",
          conversationId: "conversation",
          scope: "reactions",
          messageId: "new",
          threadId: null,
        });
        await advanceTimersAsync(10);
      }
      first.resolve([{ id: "new", reactionCount: 0 }]);
      await reading;
      await advanceTimersAsync(10);
      expect(reads).toBe(2);
      expect(client.getQueryData(key)).toEqual(fresh);
    } finally {
      first.resolve([]);
      cache.dispose();
      unsubscribe();
      client.clear();
    }
  });
}

test("the echo of an own toggle reads nothing; another person's reaction or emoji still reads", async () => {
  const client = new QueryClient();
  const timeline = queryKeys.messages("org", "conversation");
  const reactors = [...queryKeys.messageReactions("org", "conversation", "root"), null];
  const reads = { timeline: 0, reactors: 0, summary: 0 };
  const none: typeof toggled.reactions = [];
  const shown = [{ id: "root", reactions: none }];
  const readTimeline = async () => {
    reads.timeline++;
    return shown;
  };
  const readReactors = async () => {
    reads.reactors++;
    return { count: 1 };
  };
  const unsubscribes = [
    new QueryObserver(client, {
      queryKey: timeline,
      initialData: shown,
      staleTime: Infinity,
      queryFn: () => readTimeline(),
    }).subscribe(() => {}),
    new QueryObserver(client, {
      queryKey: reactors,
      initialData: { count: 0 },
      staleTime: Infinity,
      queryFn: () => readReactors(),
    }).subscribe(() => {}),
  ];
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadSummary: async () => {
      reads.summary++;
      return { reactions: toggled.reactions, replyCount: 0, hasLiveReplies: false };
    },
  });
  const hint = (actorId: string, emoji: string) => ({
    version: 1 as const,
    type: "change" as const,
    id: crypto.randomUUID(),
    domain: "messaging" as const,
    organizationId: "org",
    conversationId: "conversation",
    scope: "reactions" as const,
    messageId: "root",
    threadId: null,
    actorId,
    emoji,
  });
  try {
    await new MutationObserver(client, {
      ...reactionMutationOptions(client, "org", "conversation", "root"),
      mutationFn: async (_emoji: string) => ({ ...toggled, actorId: "me" }),
    }).mutate("👍");
    await advanceTimersAsync(25);
    const afterToggle = { ...reads };
    await cache.receive(hint("me", "👍"));
    await advanceTimersAsync(25);
    expect(reads).toEqual(afterToggle);
    await cache.receive(hint("someone", "👍"));
    await advanceTimersAsync(25);
    expect(reads.summary).toBe(afterToggle.summary + 1);
    expect(reads.reactors).toBe(afterToggle.reactors + 1);
    await cache.receive(hint("me", "🎉"));
    await advanceTimersAsync(25);
    expect(reads.summary).toBe(afterToggle.summary + 2);
  } finally {
    cache.dispose();
    unsubscribes.forEach((unsubscribe) => unsubscribe());
    client.clear();
  }
});
