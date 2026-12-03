import type { MeetingSnapshot } from "@substrate/contracts/meetings";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { meetingPollInterval, meetingQueryOptions } from "./options";
import { queryKeys } from "@/queries/keys";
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
        receiveVideo: true,
        receiveScreen: true,
        publishKinds: [],
      },
    ],
    tracks: [],
  },
};

describe("meeting snapshot polling", () => {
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
      await advanceTimersAsync(5_000);
      client.setQueryData(options.queryKey, activeMeeting);
    }
    expect(reads).toBe(0);
    // No response can reach the cache while heartbeat waits in the signaling queue.
    await advanceTimersAsync(14_000);
    expect(reads).toBe(0);
    await advanceTimersAsync(1_000);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual(ended);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
});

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
    await advanceTimersAsync(30_000);
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data).toEqual(activeMeeting);
    await advanceTimersAsync(30_000);
    expect(reads).toBe(2);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
});
