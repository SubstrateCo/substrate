import type { ConversationCallSummary } from "@substrate/contracts/meetings";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { callSummariesOptions } from "./summaries";
import { coveredReady, testChange, testRealtimeCache } from "@/queries/realtime/test-support";
import { expect, test, vi } from "bun:test";

const running: ConversationCallSummary[] = [
  {
    conversationId: "channel",
    participantCount: 1,
    participants: [{ actorId: "alice", name: "Alice", image: null }],
  },
];

test("roster changes refresh the shared sidebar read; media changes do no sidebar work", async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  const options = callSummariesOptions("org", true);
  client.setQueryData(options.queryKey, []);
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    queryFn: async () => {
      reads++;
      return running;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(
      testChange({ domain: "meetings", conversationId: "channel", scope: "call" }),
    );
    await advanceTimersAsync(100);
    expect(reads).toBe(0);
    expect(observer.getCurrentResult().data).toEqual([]);
    await cache.receive(testChange({ domain: "meetings", conversationId: "channel" }));
    await advanceTimersAsync(100);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual(running);
    await advanceTimersAsync(60_000, 1_000);
    expect(reads).toBe(1);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
    vi.useRealTimers();
  }
});

test("the sidebar recovers missed call ends with one fallback read per 30 seconds", async () => {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = callSummariesOptions("org");
  client.setQueryData(options.queryKey, running);
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    queryFn: async () => {
      reads++;
      return [];
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(30_000, 1_000);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual([]);
    await advanceTimersAsync(30_000, 1_000);
    expect(reads).toBe(2);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
});

test("reconnect recovers a missed call end without reading another workspace", async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  const options = callSummariesOptions("org", true);
  const other = callSummariesOptions("other", true);
  client.setQueryData(options.queryKey, running);
  client.setQueryData(other.queryKey, running);
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    queryFn: async () => {
      reads++;
      return [];
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(coveredReady());
    await advanceTimersAsync(100);
    reads = 0;
    await cache.receive(coveredReady());
    await advanceTimersAsync(100);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual([]);
    expect(client.getQueryData(other.queryKey)).toEqual(running);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
    vi.useRealTimers();
  }
});
