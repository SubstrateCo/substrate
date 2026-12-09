import type { MeetingRing } from "@substrate/contracts/meetings";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import {
  meetingCallOutcomes,
  meetingRingInboxOptions,
  meetingRingListOptions,
  pendingMeetingRings,
  ringsOnClientClock,
} from "./rings";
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

  test("an expired pending ring is no longer pending", () => {
    const expiresAt = Date.parse(ring.expiresAt);
    expect(pendingMeetingRings([ring], expiresAt - 1)).toEqual([ring]);
    expect(pendingMeetingRings([ring], expiresAt)).toEqual([]);
    expect(pendingMeetingRings([{ ...ring, state: "accepted" }], expiresAt - 1)).toEqual([]);
  });

  test("a client clock a minute ahead of the server still shows a new ring for its lifetime", () => {
    const serverNow = "2026-12-05T10:00:05.000Z";
    const clientNow = Date.parse(serverNow) + 60_000;
    const rings = ringsOnClientClock({ rings: [ring], serverNow }, clientNow).rings;
    expect(pendingMeetingRings(rings, clientNow)).toHaveLength(1);
    expect(pendingMeetingRings(rings, clientNow + 24_999)).toHaveLength(1);
    expect(pendingMeetingRings(rings, clientNow + 25_000)).toEqual([]);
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

describe("meeting call outcomes", () => {
  const expiresAt = Date.parse(ring.expiresAt);

  test("a pending ring past its expiry shows no answer before the server expires it", () => {
    expect(meetingCallOutcomes([ring], expiresAt - 1).get("target")).toBe("calling");
    expect(meetingCallOutcomes([ring], expiresAt).get("target")).toBe("no-answer");
  });

  test("a new ring after a decline replaces the declined outcome", () => {
    const declined = { ...ring, state: "declined" as const };
    const again = {
      ...ring,
      id: "again",
      createdAt: "2026-12-05T10:01:00.000Z",
      expiresAt: "2026-12-05T10:01:30.000Z",
    };
    expect(meetingCallOutcomes([declined], expiresAt).get("target")).toBe("declined");
    expect(meetingCallOutcomes([again, declined], expiresAt).get("target")).toBe("calling");
  });

  test("a cancelled ring shows no outcome", () => {
    expect(meetingCallOutcomes([{ ...ring, state: "cancelled" }], 0).has("target")).toBe(false);
  });
});

describe("meeting ring list while calling", () => {
  test("does not poll a pending ring while realtime hints keep it current", async () => {
    expect(await ringListReadsInFiveMinutes(true)).toBe(0);
  });

  test("polls a pending ring every 10 seconds while realtime is not live", async () => {
    expect(await ringListReadsInFiveMinutes(false)).toBe(30);
  });
});
