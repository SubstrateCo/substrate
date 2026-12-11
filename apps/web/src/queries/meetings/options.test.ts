import { ApiError } from "@substrate/contracts/http-result";
import type { MeetingSnapshot } from "@substrate/contracts/meetings";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { meetingPollInterval, meetingQueryOptions } from "./options";
import { queryKeys } from "@/queries/keys";
import { testRealtimeCache } from "@/queries/realtime/test-support";
import { describe, expect, test, vi } from "bun:test";

const activeMeeting: MeetingSnapshot = {
  availability: "available",
  conversationId: "channel",
  call: {
    id: "call",
    hostActorId: "host",
    startedAt: "2026-12-02T00:00:00.000Z",
    participants: [
      {
        id: "joined",
        actorId: "host",
        displayName: "Host",
        isHost: true,
        receiveAudio: true,
        sources: { microphone: true, camera: true, screen: false },
        receiveVideo: true,
        receiveScreen: true,
        publishKinds: [],
      },
    ],
    tracks: [],
  },
};

describe("meeting snapshot polling", () => {
  test("a transient snapshot failure retries once, while lost access is not retried", async () => {
    for (const [error, expectedReads] of [
      [new Error("Offline"), 2],
      [new ApiError("FORBIDDEN", "No access.", 403), 1],
    ] as const) {
      const client = new QueryClient();
      let reads = 0;
      try {
        const result = await client
          .query({
            ...meetingQueryOptions("org", "channel"),
            retryDelay: 0,
            queryFn: async () => {
              reads++;
              throw error;
            },
          })
          .catch((failure: Error) => failure);
        expect(result).toBe(error);
        expect(reads).toBe(expectedReads);
      } finally {
        client.clear();
      }
    }
  });

  test("thread snapshots do not overwrite the conversation call or ring inbox", () => {
    const client = new QueryClient();
    const conversation = meetingQueryOptions("organization", "channel");
    const thread = meetingQueryOptions("organization", "channel", undefined, "thread");
    client.setQueryData(conversation.queryKey, activeMeeting);
    client.setQueryData(thread.queryKey, { ...activeMeeting, call: null });
    client.setQueryData(queryKeys.meetingRingInbox("organization"), { rings: [] });
    expect(client.getQueryData(conversation.queryKey)).toEqual(activeMeeting);
    expect(client.getQueryData(thread.queryKey)).toEqual({ ...activeMeeting, call: null });
    client.clear();
  });
  test("polls in the background only for active call participants", () => {
    expect(
      meetingQueryOptions("organization", "channel", "joined").refetchIntervalInBackground,
    ).toBe(true);
    expect(meetingQueryOptions("organization", "channel").refetchIntervalInBackground).toBe(false);
  });

  test("uses safety polling while this renderer is admitted to the call", () => {
    expect(meetingPollInterval(activeMeeting, "joined")).toBe(15_000);
  });

  test("keeps channel entry and prejoin at the fallback interval", () => {
    expect(meetingPollInterval(activeMeeting)).toBe(30_000);
    expect(meetingPollInterval(undefined)).toBe(30_000);
  });

  test("uses the prejoin fallback after the participant is removed or the call ends", () => {
    expect(meetingPollInterval(activeMeeting, "removed")).toBe(30_000);
    expect(meetingPollInterval({ ...activeMeeting, call: null }, "joined")).toBe(30_000);
  });

  test("an admitted participant keeps safety polling while realtime is live", () => {
    expect(meetingPollInterval(activeMeeting, "joined", true)).toBe(15_000);
  });
});

test("prejoin does not poll while realtime hints keep the snapshot current", async () => {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = meetingQueryOptions("organization", "channel", undefined, undefined, true);
  client.setQueryData(options.queryKey, { ...activeMeeting, call: null });
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return activeMeeting;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(5 * 60_000, 1_000);
    expect(reads).toBe(0);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
});

test("healthy heartbeat snapshots avoid GETs, but a stalled signaling queue still recovers a missed end", async () => {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = meetingQueryOptions("organization", "channel", "joined");
  client.setQueryData(options.queryKey, activeMeeting);
  let reads = 0;
  const ended: MeetingSnapshot = { ...activeMeeting, call: null };
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return ended;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    for (let second = 5; second <= 60; second += 5) {
      await advanceTimersAsync(5_000, 1_000);
      client.setQueryData(options.queryKey, activeMeeting);
    }
    expect(reads).toBe(0);
    await advanceTimersAsync(14_000, 1_000);
    expect(reads).toBe(0);
    await advanceTimersAsync(1_000, 1_000);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual(ended);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
});

for (const scope of ["call", undefined] as const) {
  test(`a ${scope ?? "start or end"} hint reads the snapshot again ${scope ? "only in the call" : "in every view"}`, async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const reads = { joined: 0, header: 0 };
    const observe = (options: ReturnType<typeof meetingQueryOptions>, kind: keyof typeof reads) => {
      client.setQueryData(options.queryKey, activeMeeting);
      return new QueryObserver(client, {
        ...options,
        staleTime: Infinity,
        refetchInterval: false,
        queryFn: async () => {
          reads[kind]++;
          return activeMeeting;
        },
      }).subscribe(() => {});
    };
    const unsubscribes = [
      observe(meetingQueryOptions("org", "channel", "joined"), "joined"),
      observe(meetingQueryOptions("org", "channel"), "joined"),
      observe(meetingQueryOptions("org", "channel", undefined, "thread"), "header"),
    ];
    const cache = testRealtimeCache(client);
    try {
      await cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "meetings",
        conversationId: "channel",
        ...(scope && { scope }),
      });
      await advanceTimersAsync(100);
      expect(reads).toEqual({ joined: 1, header: scope ? 0 : 1 });
      expect(
        client.getQueryState(queryKeys.meeting("org", "channel", "thread"))?.isInvalidated,
      ).toBe(!!scope);
    } finally {
      cache.dispose();
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      client.clear();
      vi.useRealTimers();
    }
  });
}

test("prejoin recovers missed changes with two snapshot GETs per minute", async () => {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = meetingQueryOptions("organization", "channel");
  client.setQueryData(options.queryKey, { ...activeMeeting, call: null });
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return activeMeeting;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(30_000, 1_000);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual(activeMeeting);
    await advanceTimersAsync(30_000, 1_000);
    expect(reads).toBe(2);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
});

for (const { call, live, reads } of [
  { call: false, live: true, reads: 0 },
  { call: true, live: true, reads: 1 },
  { call: false, live: false, reads: 1 },
]) {
  test(`a conversation switch ${reads ? "reads" : "reads no"} snapshot ${call ? "with a known call" : "with no known call"}${live ? "" : " while realtime is not live"}`, async () => {
    vi.useFakeTimers();
    const wasServer = environmentManager.isServer();
    environmentManager.setIsServer(() => false);
    const client = new QueryClient();
    const options = meetingQueryOptions("org", "channel", undefined, undefined, live);
    client.setQueryData(options.queryKey, call ? activeMeeting : { ...activeMeeting, call: null }, {
      updatedAt: Date.now() - 60_000,
    });
    let count = 0;
    const observer = new QueryObserver(client, {
      ...options,
      queryFn: async () => {
        count++;
        return activeMeeting;
      },
    });
    const cache = testRealtimeCache(client);
    const unsubscribe = observer.subscribe(() => {});
    try {
      await advanceTimersAsync(100);
      expect(count).toBe(reads);
      if (!call && live) {
        await cache.receive({
          version: 1,
          type: "change",
          id: crypto.randomUUID(),
          organizationId: "org",
          domain: "meetings",
          conversationId: "channel",
        });
        await advanceTimersAsync(100);
        expect(count).toBe(1);
        expect(observer.getCurrentResult().data).toEqual(activeMeeting);
      }
    } finally {
      cache.dispose();
      unsubscribe();
      client.clear();
      environmentManager.setIsServer(() => wasServer);
      vi.useRealTimers();
    }
  });
}
