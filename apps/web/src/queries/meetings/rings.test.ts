import type { MeetingRing } from "@substrate/contracts/meeting-rings";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { meetingRingInboxOptions, meetingRingListOptions } from "./rings";
import { describe, expect, test, vi } from "bun:test";

const ring: MeetingRing = {
  id: "ring",
  conversationId: "channel",
  callId: "call",
  callerActorId: "caller",
  targetActorId: "target",
  callerDisplayName: "Caller",
  state: "pending",
  createdAt: "2026-12-05T10:00:00.000Z",
  expiresAt: "2026-12-05T10:00:30.000Z",
};

async function inboxReadsInFiveMinutes(live: boolean) {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = meetingRingInboxOptions("organization", live);
  client.setQueryData(options.queryKey, { rings: [], serverNow: ring.createdAt });
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return { rings: [], serverNow: ring.createdAt };
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(5 * 60_000, 1_000);
    return reads;
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
}

describe("meeting ring inbox", () => {
  test("does not poll while realtime hints keep it current", async () => {
    expect(await inboxReadsInFiveMinutes(true)).toBe(0);
  });

  test("polls every 30 seconds while realtime is not live", async () => {
    expect(await inboxReadsInFiveMinutes(false)).toBe(10);
  });
});

async function ringListReadsInFiveMinutes(live: boolean) {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = meetingRingListOptions("organization", "channel", "call", live);
  client.setQueryData(options.queryKey, { rings: [ring], serverNow: ring.createdAt });
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return { rings: [ring], serverNow: ring.createdAt };
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(5 * 60_000, 1_000);
    return reads;
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
}

describe("meeting ring list while calling", () => {
  test("does not poll a pending ring while realtime hints keep it current", async () => {
    expect(await ringListReadsInFiveMinutes(true)).toBe(0);
  });

  test("polls a pending ring every 10 seconds while realtime is not live", async () => {
    expect(await ringListReadsInFiveMinutes(false)).toBe(30);
  });
});
