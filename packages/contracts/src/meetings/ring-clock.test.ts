import { pendingMeetingRings, ringsOnClientClock } from "./ring-clock.ts";
import type { MeetingRing } from "./rings.ts";
import { expect, test } from "bun:test";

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
