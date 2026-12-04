import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { testRealtimeCache } from "../../realtime/test-support";
import { reactionMutationOptions } from "./reactions";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

for (const source of ["local", "realtime"] as const) {
  for (const messageId of ["root", "reply"]) {
    test(`${source} reaction on ${messageId} refreshes only pages and previews displaying it`, async () => {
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
        reads[name] = 0;
        const read = async () => {
          reads[name]++;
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
        if (source === "local")
          await reactionMutationOptions(client, "org", "conversation", messageId).onSuccess();
        else {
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
        }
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
        await reactionMutationOptions(client, "org", "conversation", "new").onSuccess();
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
