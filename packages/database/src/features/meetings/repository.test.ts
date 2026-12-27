import { organizationConnections } from "../../core/connections/schema";
import { member } from "../../core/organizations/schema";
import { AccessDeniedError, ConflictError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { messagingConversations, messagingParticipants } from "../messaging/schema";
import {
  createMeetingRepository,
  finishMeetingCleanup,
  meetingCleanupWork,
  sweepMeetingState,
} from "./repository";
import {
  meetingCalls,
  meetingConnections,
  meetingDemands,
  meetingEndpoints,
  meetingTracks,
} from "./schema";
import { expect, spyOn, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";

const fixture = setupDatabase();
const meetings = (userId = "alice", organizationId = fixture.orgA) =>
  createMeetingRepository(fixture.db, { userId, organizationId });

async function channel(emails = ["bob@example.com"]) {
  const result = await fixture
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Meeting", private: true, emails });
  return result.id;
}
async function joinedPair() {
  const conversationId = await channel();
  const alice = await meetings().join(conversationId);
  const bob = await meetings("bob").join(conversationId);
  const callId = alice.snapshot.call!.id;
  const aliceInput = {
    sources: { microphone: false, camera: false, screen: false },
    organizationId: fixture.orgA,
    conversationId,
    callId,
    participantId: alice.participantId,
  };
  const bobInput = {
    ...aliceInput,
    participantId: bob.participantId,
  };
  const send = await meetings().reserve(aliceInput, "connect", undefined, "send");
  const a = { ...aliceInput, connectionId: send.connection.id };
  await meetings().finish(a, send.operationId, [], false);
  const receive = await meetings("bob").reserve(bobInput, "connect", undefined, "receive");
  const b = { ...bobInput, connectionId: receive.connection.id };
  await meetings("bob").finish(b, receive.operationId, [], false, "receive");
  return { a, b };
}
async function publication(a: Awaited<ReturnType<typeof joinedPair>>["a"]) {
  const input = {
    ...a,
    sessionDescription: { type: "offer" as const, sdp: "test" },
    tracks: [{ kind: "audio" as const, mid: "0" }],
  };
  return meetings().reserve(a, "publish", input);
}

test("meeting hot paths reuse claimed state within a driver statement budget", async () => {
  const { a, b } = await joinedPair();
  const ready = {
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" as const }],
  };
  await meetings("bob").heartbeat(ready);
  const heartbeat = await measureDatabaseWork(() => meetings("bob").heartbeat(ready));
  expect(
    heartbeat.result.call?.participants.find((p) => p.id === a.participantId)?.publishKinds,
  ).toEqual(["audio"]);
  const reserve = await measureDatabaseWork(() => publication(a));
  const id = reserve.result.allocations[0]!.id;
  expect(reserve.result.allowedSending).toEqual([{ mid: "0", kind: "audio" }]);
  const finish = await measureDatabaseWork(() =>
    meetings().finish(a, reserve.result.operationId, [{ id, mid: "0" }], false),
  );
  expect((await meetings().snapshot(a.conversationId)).call?.tracks).toEqual([
    { id, participantId: a.participantId, kind: "audio" },
  ]);
  expect(heartbeat.statements).toBeLessThanOrEqual(14);
  expect(reserve.statements).toBeLessThanOrEqual(15);
  expect(finish.statements).toBeLessThanOrEqual(16);
});

test("multi-track publish, subscribe, and close stay bounded without per-track SQL loops", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: true,
    receiveScreen: true,
    demands: (["audio", "video", "screen"] as const).map((kind) => ({
      participantId: a.participantId,
      kind,
    })),
  });
  const pubReserve = await measureDatabaseWork(() =>
    meetings().reserve(a, "publish", {
      ...a,
      sessionDescription: { type: "offer", sdp: "all" },
      tracks: [
        { kind: "audio", mid: "0" },
        { kind: "video", mid: "1" },
        { kind: "screen", mid: "2" },
      ],
    }),
  );
  expect(pubReserve.result.allocations).toHaveLength(3);
  expect(pubReserve.statements).toBeLessThanOrEqual(15);
  await meetings().attachSession(
    a.connectionId,
    pubReserve.result.operationId,
    "publisher",
    "test",
  );
  const pubFinish = await measureDatabaseWork(() =>
    meetings().finish(
      a,
      pubReserve.result.operationId,
      pubReserve.result.allocations.map((track, index) => ({ id: track.id, mid: String(index) })),
      false,
    ),
  );
  expect(pubFinish.statements).toBeLessThanOrEqual(16);

  const sourceIds = pubReserve.result.allocations.map((track) => track.id);
  const subReserve = await measureDatabaseWork(() =>
    meetings("bob").reserve(b, "subscribe", { ...b, trackIds: sourceIds }),
  );
  expect(subReserve.result.allocations).toHaveLength(3);
  expect(subReserve.result.sources.every((source) => source.sessionId === "publisher")).toBe(true);
  expect(subReserve.statements).toBeLessThanOrEqual(15);
  await meetings("bob").attachSession(
    b.connectionId,
    subReserve.result.operationId,
    "receiver",
    "test",
  );
  const subFinish = await measureDatabaseWork(() =>
    meetings("bob").finish(
      b,
      subReserve.result.operationId,
      subReserve.result.allocations.map((track, index) => ({
        id: track.id,
        mid: String(index + 10),
      })),
      false,
      "receive",
    ),
  );
  expect(subFinish.statements).toBeLessThanOrEqual(16);

  const closed = await measureDatabaseWork(() =>
    meetings().close({ ...a, direction: "send", trackIds: sourceIds }),
  );
  expect(closed.statements).toBeLessThanOrEqual(16);
  const status = await measureDatabaseWork(() =>
    meetings().closure({ ...a, direction: "send", trackIds: sourceIds }),
  );
  expect(status.result.status).toBe("pending");
  expect(status.result.snapshot.call?.tracks).toEqual([]);
  expect(status.statements).toBeLessThanOrEqual(12);
});

test("heartbeat still reconciles presence and lease deadlines crossed during its write", async () => {
  const { a, b } = await joinedPair();
  let now = Date.now();
  await fixture.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(now - 19_000) })
    .where(eq(meetingEndpoints.id, a.participantId));
  await fixture.db
    .update(meetingConnections)
    .set({ operationId: crypto.randomUUID(), operationUntil: new Date(now + 1_000) })
    .where(eq(meetingConnections.id, b.connectionId));
  const recorded = recordQueries((query) => {
    if (query.startsWith('update "meeting_endpoints" set "heartbeat_at"')) now += 2_000;
  });
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  try {
    const snapshot = await createMeetingRepository(recorded.db, {
      userId: "bob",
      organizationId: fixture.orgA,
    }).heartbeat({
      ...b,
      receiveAudio: true,
      receiveVideo: false,
      receiveScreen: false,
      demands: [{ participantId: a.participantId, kind: "audio" }],
    });
    expect(snapshot.call?.participants.map((p) => p.id)).toEqual([b.participantId]);
    expect(snapshot.call?.participants[0]?.receiveAudio).toBe(false);
    const [connection] = await fixture.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, b.connectionId));
    expect(connection?.retiredAt).not.toBeNull();
    expect(await fixture.db.select().from(meetingDemands)).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});

test("finishing an allocation does not retire it when its cleared lease expires during the write", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const reserved = await publication(a);
  const start = Date.now();
  let now = start;
  await fixture.db
    .update(meetingConnections)
    .set({ operationUntil: new Date(now + 1_000) })
    .where(eq(meetingConnections.id, a.connectionId));
  const recorded = recordQueries((query) => {
    if (query.startsWith('update "meeting_connections" set "operation_id"')) now += 2_000;
  });
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  try {
    const result = await createMeetingRepository(recorded.db, {
      userId: "alice",
      organizationId: fixture.orgA,
    }).finish(a, reserved.operationId, [{ id: reserved.allocations[0]!.id, mid: "0" }], false);
    expect(now).toBeGreaterThanOrEqual(start + 2_000);
    expect(result.lost).toEqual([]);
    const [connection] = await fixture.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, a.connectionId));
    expect(connection).toMatchObject({
      retiredAt: null,
      operationId: null,
      operationUntil: null,
    });
    const [track] = await fixture.db
      .select()
      .from(meetingTracks)
      .where(eq(meetingTracks.id, reserved.allocations[0]!.id));
    expect(track?.state).toBe("active");
  } finally {
    clock.mockRestore();
  }
});

test("quality reserves only active owned camera subscriptions and releases without retiring", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: false,
    receiveVideo: true,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "video" }],
  });
  const published = await meetings().reserve(a, "publish", {
    ...a,
    sessionDescription: { type: "offer", sdp: "camera" },
    tracks: [{ kind: "video", mid: "0" }],
  });
  await meetings().attachSession(a.connectionId, published.operationId, "publisher", "test");
  const cameraId = published.allocations[0]!.id;
  await meetings().finish(a, published.operationId, [{ id: cameraId, mid: "0" }], false);
  const subscribed = await meetings("bob").reserve(b, "subscribe", { ...b, trackIds: [cameraId] });
  const id = subscribed.allocations[0]!.id;
  await meetings("bob").attachSession(b.connectionId, subscribed.operationId, "receiver", "test");
  await meetings("bob").finish(b, subscribed.operationId, [{ id, mid: "7" }], true, "receive");
  expect(
    await rejection(meetings("bob").reserve(b, "quality", undefined, "receive", [id])),
  ).toBeInstanceOf(ConflictError);
  const answer = await meetings("bob").reserve(b, "renegotiate", undefined, "receive");
  await meetings("bob").finish(b, answer.operationId, [], false, "receive");
  expect(
    await rejection(meetings("bob").reserve(b, "quality", undefined, "receive", [cameraId])),
  ).toBeInstanceOf(AccessDeniedError);
  const before = await fixture.db.select().from(meetingTracks);
  const reserved = await meetings("bob").reserve(b, "quality", undefined, "receive", [id]);
  expect(reserved.allocations).toMatchObject([{ id, mid: "7", sourceTrackId: cameraId }]);
  expect(reserved.sources).toMatchObject([{ id: cameraId, sessionId: "publisher" }]);
  expect(
    await rejection(meetings("bob").reserve(b, "quality", undefined, "receive", [id])),
  ).toBeInstanceOf(ConflictError);
  await meetings("bob").releaseOperation(b.connectionId, crypto.randomUUID());
  expect(
    await rejection(meetings("bob").reserve(b, "quality", undefined, "receive", [id])),
  ).toBeInstanceOf(ConflictError);
  await meetings("bob").releaseOperation(b.connectionId, reserved.operationId);
  const [connection] = await fixture.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, b.connectionId));
  expect(connection).toMatchObject({
    operationId: null,
    operationUntil: null,
    needsAnswer: false,
    retiredAt: null,
  });
  expect(await fixture.db.select().from(meetingTracks)).toEqual(before);
  const bob = await fixture.forSession("bob");
  const lock = await bob.meetings.reserve(b, "quality", undefined, "receive", [id]);
  expect(lock.hints).toEqual([]);
  expect(lock.outbox).toBeUndefined();
  const released = await bob.meetings.releaseOperation(b.connectionId, lock.result.operationId);
  expect(released.hints).toEqual([]);
  expect(released.outbox).toBeUndefined();
});

test("steady-state heartbeat preserves demand rows regardless of order or duplicates", async () => {
  const { a, b } = await joinedPair();
  const ready = {
    ...b,
    receiveAudio: true,
    receiveVideo: true,
    receiveScreen: false,
    demands: [
      { participantId: a.participantId, kind: "audio" as const },
      { participantId: a.participantId, kind: "video" as const },
    ],
  };
  await meetings("bob").heartbeat(ready);
  const before = await fixture.db.select().from(meetingDemands).orderBy(meetingDemands.id);
  expect(before).toHaveLength(2);
  await meetings("bob").heartbeat({
    ...ready,
    demands: [ready.demands[1]!, ready.demands[0]!, ready.demands[1]!],
  });
  expect(await fixture.db.select().from(meetingDemands).orderBy(meetingDemands.id)).toEqual(before);
  const snapshot = await meetings("bob").heartbeat({
    ...ready,
    receiveVideo: false,
    receiveScreen: true,
    demands: [
      ...ready.demands,
      { participantId: a.participantId, kind: "screen" },
      { participantId: a.participantId, kind: "screen" },
      { participantId: b.participantId, kind: "audio" },
      { participantId: crypto.randomUUID(), kind: "audio" },
    ],
  });
  const changed = await fixture.db.select().from(meetingDemands);
  expect(changed.map((d) => ({ source: d.sourceEndpointId, kind: d.kind }))).toEqual(
    expect.arrayContaining([
      { source: a.participantId, kind: "audio" },
      { source: a.participantId, kind: "screen" },
    ]),
  );
  expect(changed).toHaveLength(2);
  expect(snapshot.call?.participants.find((p) => p.id === a.participantId)?.publishKinds).toEqual([
    "audio",
    "screen",
  ]);
  await meetings("bob").heartbeat({ ...ready, demands: [] });
  expect(await fixture.db.select().from(meetingDemands)).toEqual([]);
});

test("access-only verification rejects nonmembers without admitting a call", async () => {
  const conversationId = await channel([]);
  await meetings().verifyAccess(conversationId);
  expect(await rejection(meetings("bob").verifyAccess(conversationId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await fixture.db.select().from(meetingCalls)).toEqual([]);
});

test("joined public channels and explicit human participants admit meetings", async () => {
  const publicChannel = await fixture
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Public", private: false });
  expect((await meetings().snapshot(publicChannel.id)).availability).toBe("available");
  expect(await rejection(meetings("bob").join(publicChannel.id))).toBeInstanceOf(AccessDeniedError);
  const conversationId = await channel([]);
  expect(await rejection(meetings("bob").join(conversationId))).toBeInstanceOf(AccessDeniedError);
  const agentScope = createMeetingRepository(fixture.db, {
    userId: "alice",
    organizationId: fixture.orgA,
    actorEntityId: fixture.alice,
  });
  expect(await rejection(agentScope.join(conversationId))).toBeInstanceOf(AccessDeniedError);
});

test("external channel consent does not authorize meetings through a limited global connection", async () => {
  const conversationId = await channel(["outside@example.com"]);
  await fixture.db.update(organizationConnections).set({ approval: "limited" });
  expect(await rejection(meetings("outsider", fixture.orgB).join(conversationId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await fixture.db.update(organizationConnections).set({ approval: "active" });
  const external = await meetings("outsider", fixture.orgB).join(conversationId);
  expect(external.snapshot.call?.participants.map((p) => p.actorId)).toContain(fixture.outsider);
  await fixture.db
    .update(messagingParticipants)
    .set({ consentedAt: null })
    .where(eq(messagingParticipants.actorEntityId, fixture.outsider));
  expect(
    await rejection(meetings("outsider", fixture.orgB).snapshot(conversationId)),
  ).toBeInstanceOf(AccessDeniedError);
  await Array.fromAsync(sweepMeetingState(fixture.db));
  expect(
    await fixture.db.select().from(meetingEndpoints).where(isNull(meetingEndpoints.endedAt)),
  ).toEqual([]);
});

test("receiver demand can precede publication; solo and unused sources cannot publish", async () => {
  const { a, b } = await joinedPair();
  expect(await rejection(publication(a))).toBeInstanceOf(ConflictError);
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const snapshot = await meetings().snapshot(a.conversationId);
  expect(snapshot.call?.participants.find((p) => p.id === a.participantId)?.publishKinds).toEqual([
    "audio",
  ]);
  const reserved = await publication(a);
  expect(reserved.allocations).toMatchObject([
    { endpointId: a.participantId, kind: "audio", state: "pending" },
  ]);
  const video = {
    ...a,
    sessionDescription: { type: "offer" as const, sdp: "test" },
    tracks: [{ kind: "video" as const, mid: "1" }],
  };
  expect(await rejection(meetings().reserve(a, "publish", video))).toBeInstanceOf(ConflictError);
});

test("demand withdrawal fences both the publication and its subscription", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const published = await publication(a);
  const trackId = published.allocations[0]!.id;
  await meetings().attachSession(a.connectionId, published.operationId, "publisher", "test");
  await meetings().finish(a, published.operationId, [{ id: trackId, mid: "0" }], false);
  const subscription = await meetings("bob").reserve(b, "subscribe", { ...b, trackIds: [trackId] });
  await meetings("bob").attachSession(b.connectionId, subscription.operationId, "receiver", "test");
  await meetings("bob").finish(
    b,
    subscription.operationId,
    [{ id: subscription.allocations[0]!.id, mid: "1" }],
    false,
    "receive",
  );
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
  });
  expect(await fixture.db.select({ state: meetingTracks.state }).from(meetingTracks)).toEqual([
    { state: "closing" },
    { state: "closing" },
  ]);
  expect((await meetings().snapshot(a.conversationId)).call?.tracks).toEqual([]);
});

test("host end wins over in-flight allocation completion and keeps provider cleanup state", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const reserved = await publication(a);
  await meetings().attachSession(
    a.connectionId,
    reserved.operationId,
    "late-provider-session",
    "test",
  );
  await meetings().end(a);
  expect(
    await rejection(
      meetings().finish(
        a,
        reserved.operationId,
        [{ id: reserved.allocations[0]!.id, mid: "0" }],
        false,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  const [endpoint] = await fixture.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, a.participantId));
  expect(endpoint?.endedAt).toBeInstanceOf(Date);
  const [connection] = await fixture.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, a.connectionId));
  expect(connection?.providerSessionId).toBe("late-provider-session");
  expect(connection?.operationId).toBe(reserved.operationId);
  expect(await fixture.db.select({ state: meetingTracks.state }).from(meetingTracks)).toEqual([
    { state: "closing" },
  ]);
});

test("a provider session allocated after revocation is retained for cleanup despite rejecting admission", async () => {
  const { a } = await joinedPair();
  const reserved = await meetings().reserve(a, "replace", undefined, "send");
  await meetings().end(a);
  const error = await rejection(
    meetings().attachSession(
      reserved.connection.id,
      reserved.operationId,
      "allocated-after-end",
      "test",
    ),
  );
  expect(error).toBeInstanceOf(ConflictError);
  const [connection] = await fixture.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, reserved.connection.id));
  expect(connection).toMatchObject({
    retiredAt: expect.any(Date),
    providerSessionId: "allocated-after-end",
    operationId: reserved.operationId,
  });
  expect(await meetingCleanupWork(fixture.db)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        connection: expect.objectContaining({
          id: reserved.connection.id,
          providerSessionId: "allocated-after-end",
        }),
      }),
    ]),
  );
});

test("membership loss and heartbeat expiry revoke endpoints without client cooperation", async () => {
  const { a, b } = await joinedPair();
  await fixture.db.delete(member).where(eq(member.userId, "bob"));
  await Array.fromAsync(sweepMeetingState(fixture.db));
  expect((await meetings().snapshot(a.conversationId)).call?.participants.map((p) => p.id)).toEqual(
    [a.participantId],
  );
  await fixture.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(0) })
    .where(eq(meetingEndpoints.id, a.participantId));
  await Array.fromAsync(sweepMeetingState(fixture.db));
  expect((await meetings().snapshot(a.conversationId)).call).toBeNull();
  expect(
    await rejection(
      meetings("bob").heartbeat({
        ...b,
        receiveAudio: true,
        receiveVideo: false,
        receiveScreen: false,
        demands: [],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("host removal bans rejoin for the call; ordinary rejoin invalidates an old endpoint", async () => {
  const { a, b } = await joinedPair();
  const replacement = await meetings("bob").join(a.conversationId);
  expect(replacement.participantId).not.toBe(b.participantId);
  expect(
    await rejection(meetings("bob").reserve(b, "subscribe", { ...b, trackIds: [] })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(meetings().remove({ ...a, participantId: b.participantId })),
  ).toBeInstanceOf(AccessDeniedError);
  const current = await meetings("bob").join(a.conversationId);
  await meetings().remove({ ...a, participantId: current.participantId });
  expect(await rejection(meetings("bob").join(a.conversationId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(meetings("bob").end(a))).toBeInstanceOf(AccessDeniedError);
});

test("concurrent starts never create two live calls or two live endpoints for one human", async () => {
  const conversationId = await channel();
  const results = await Promise.allSettled([
    meetings().join(conversationId),
    meetings().join(conversationId),
  ]);
  expect(results.some((r) => r.status === "fulfilled")).toBe(true);
  expect(
    await fixture.db
      .select()
      .from(meetingCalls)
      .where(and(eq(meetingCalls.conversationId, conversationId), isNull(meetingCalls.endedAt))),
  ).toHaveLength(1);
  expect(
    await fixture.db.select().from(meetingEndpoints).where(isNull(meetingEndpoints.endedAt)),
  ).toHaveLength(1);
});

test("deleting a channel retains revoked provider sessions for cleanup", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const reserved = await publication(a);
  await meetings().attachSession(a.connectionId, reserved.operationId, "retained-session", "test");
  await fixture.db
    .delete(messagingConversations)
    .where(eq(messagingConversations.id, a.conversationId));
  await Array.fromAsync(sweepMeetingState(fixture.db));
  const [endpoint] = await fixture.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, a.participantId));
  expect(
    await fixture.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, a.connectionId)),
  ).toMatchObject([{ providerSessionId: "retained-session" }]);
  expect(endpoint?.endedAt).toBeInstanceOf(Date);
  expect(
    await fixture.db.select().from(meetingCalls).where(eq(meetingCalls.id, a.callId)),
  ).toMatchObject([{ conversationId: null }]);
});

test("send and receive handles bind distinct SFU sessions and reject the wrong direction", async () => {
  const { a } = await joinedPair();
  const send = await meetings().reserve(a, "connect", undefined, "send");
  await meetings().attachSession(send.connection.id, send.operationId, "send-session", "test");
  await meetings().finish(a, send.operationId, [], false, "send");
  const receive = await meetings().reserve(a, "connect", undefined, "receive");
  expect(receive.connection.id).not.toBe(send.connection.id);
  await meetings().attachSession(
    receive.connection.id,
    receive.operationId,
    "receive-session",
    "test",
  );
  await meetings().finish(
    { ...a, connectionId: receive.connection.id },
    receive.operationId,
    [],
    false,
    "receive",
  );
  const connections = await fixture.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.endpointId, a.participantId));
  expect(connections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ direction: "send", providerSessionId: "send-session" }),
      expect.objectContaining({ direction: "receive", providerSessionId: "receive-session" }),
    ]),
  );
  const wrong = { ...a, connectionId: send.connection.id, trackIds: [] };
  expect(await rejection(meetings().reserve(wrong, "subscribe", wrong))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("new demand cannot revive an allocation fenced while its provider request was in flight", async () => {
  const { a, b } = await joinedPair();
  const ready = {
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" as const }],
  };
  await meetings("bob").heartbeat(ready);
  const reserved = await publication(a);
  await meetings().attachSession(a.connectionId, reserved.operationId, "uncertain-session", "test");
  await meetings("bob").heartbeat({ ...ready, demands: [] });
  await meetings("bob").heartbeat(ready);
  expect(
    await rejection(
      meetings().finish(
        a,
        reserved.operationId,
        [{ id: reserved.allocations[0]!.id, mid: "0" }],
        false,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(await fixture.db.select({ state: meetingTracks.state }).from(meetingTracks)).toEqual([
    { state: "closing" },
  ]);
  await meetings().fail(a.connectionId, reserved.operationId);
  const replacement = await meetings().reserve(a, "connect", undefined, "send");
  const renewed = { ...a, connectionId: replacement.connection.id };
  await meetings().finish(renewed, replacement.operationId, [], false);
  expect(replacement.connection.id).not.toBe(a.connectionId);
  expect((await publication(renewed)).allocations).toHaveLength(1);
  expect((await meetings().snapshot(a.conversationId)).call?.participants.map((p) => p.id)).toEqual(
    [a.participantId, b.participantId],
  );
});

test("discard and failed allocation retire only their connection generation, not the human or other direction", async () => {
  const { a, b } = await joinedPair();
  const receiver = await meetings().reserve(a, "connect", undefined, "receive");
  const receiveInput = { ...a, connectionId: receiver.connection.id };
  await meetings().attachSession(
    receiver.connection.id,
    receiver.operationId,
    "healthy-receiver",
    "test",
  );
  await meetings().finish(receiveInput, receiver.operationId, [], false, "receive");
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const failed = await publication(a);
  await meetings().attachSession(a.connectionId, failed.operationId, "uncertain-sender", "test");
  await meetings().fail(a.connectionId, failed.operationId);
  const work = await meetingCleanupWork(fixture.db, { connectionId: a.connectionId });
  expect(work[0]?.connection).toMatchObject({
    providerSessionId: "uncertain-sender",
    operationId: failed.operationId,
  });
  expect(work[0]?.connection.retiredAt).toBeInstanceOf(Date);
  const replacement = await meetings().reserve(a, "connect", undefined, "send");
  const newSend = { ...a, connectionId: replacement.connection.id };
  await meetings().attachSession(
    newSend.connectionId,
    replacement.operationId,
    "fresh-sender",
    "test",
  );
  await meetings().finish(newSend, replacement.operationId, [], false);
  await finishMeetingCleanup(fixture.db, a.connectionId, [], true);
  const connections = await fixture.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.endpointId, a.participantId));
  expect(connections.find((c) => c.id === receiver.connection.id)).toMatchObject({
    providerSessionId: "healthy-receiver",
    retiredAt: null,
  });
  expect(connections.find((c) => c.id === newSend.connectionId)).toMatchObject({
    providerSessionId: "fresh-sender",
    retiredAt: null,
  });
  await meetings().discard({ ...newSend, direction: "send" });
  const snapshot = await meetings().snapshot(a.conversationId);
  expect(snapshot.call?.participants.map((p) => p.id)).toEqual([a.participantId, b.participantId]);
  expect(
    await fixture.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, receiver.connection.id)),
  ).toMatchObject([{ retiredAt: null, providerSessionId: "healthy-receiver" }]);
});

test("a retired sender cannot close its replacement's publication", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const old = await publication(a);
  await meetings().attachSession(a.connectionId, old.operationId, "old", "test");
  await meetings().fail(a.connectionId, old.operationId);
  const replacement = await meetings().reserve(a, "connect", undefined, "send");
  const current = { ...a, connectionId: replacement.connection.id };
  await meetings().attachSession(current.connectionId, replacement.operationId, "current", "test");
  await meetings().finish(current, replacement.operationId, [], false);
  const reserved = await publication(current);
  const id = reserved.allocations[0]!.id;
  await meetings().finish(current, reserved.operationId, [{ id, mid: "0" }], false);
  await rejection(meetings().close({ ...a, direction: "send", trackIds: [id] }));
  const [track] = await fixture.db.select().from(meetingTracks).where(eq(meetingTracks.id, id));
  expect(track?.state).toBe("active");
  await meetings().close({ ...current, direction: "send", trackIds: [id] });
});

test("a closing publication cannot be replaced until provider cleanup confirms closure", async () => {
  const { a, b } = await joinedPair();
  await meetings("bob").heartbeat({
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" }],
  });
  const reserved = await publication(a);
  await meetings().attachSession(a.connectionId, reserved.operationId, "publisher", "test");
  const trackId = reserved.allocations[0]!.id;
  await meetings().finish(a, reserved.operationId, [{ id: trackId, mid: "0" }], false);
  const close = { ...a, direction: "send" as const, trackIds: [trackId] };
  await meetings().close(close);
  expect((await meetings().closure(close)).status).toBe("pending");
  expect(await rejection(publication(a))).toBeInstanceOf(ConflictError);
  await finishMeetingCleanup(fixture.db, a.connectionId, [trackId], false);
  expect((await meetings().closure(close)).status).toBe("closed");
  expect((await publication(a)).allocations[0]?.id).not.toBe(trackId);
});

test("active media recovery renews presence without reviving an expired endpoint", async () => {
  const { a } = await joinedPair();
  const oldHeartbeat = new Date(Date.now() - 15_000);
  await fixture.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: oldHeartbeat })
    .where(eq(meetingEndpoints.id, a.participantId));
  const reserved = await meetings().reserve(a, "connect", undefined, "send");
  await meetings().finish(a, reserved.operationId, [], false);
  const [endpoint] = await fixture.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, a.participantId));
  expect(endpoint!.heartbeatAt.getTime()).toBeGreaterThan(oldHeartbeat.getTime());
  expect(endpoint?.endedAt).toBeNull();
  await fixture.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(Date.now() - 21_000) })
    .where(eq(meetingEndpoints.id, a.participantId));
  expect(await rejection(meetings().reserve(a, "connect", undefined, "send"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("receive replacement requires fresh readiness but reports recoverable state as conflict, not access loss", async () => {
  const { a, b } = await joinedPair();
  await fixture.messaging("alice").addMembers(a.conversationId, ["outside@example.com"]);
  await fixture.db.update(organizationConnections).set({ approval: "active" });
  const observer = await meetings("outsider", fixture.orgB).join(a.conversationId);
  const ready = {
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" as const }],
  };
  await meetings("bob").heartbeat({ ...b, ...ready });
  await meetings("outsider", fixture.orgB).heartbeat({
    ...a,
    organizationId: fixture.orgB,
    participantId: observer.participantId,
    ...ready,
  });
  const published = await publication(a);
  const trackId = published.allocations[0]!.id;
  await meetings().attachSession(
    a.connectionId,
    published.operationId,
    "healthy-publisher",
    "test",
  );
  await meetings().finish(a, published.operationId, [{ id: trackId, mid: "0" }], false);
  await meetings("bob").discard({ ...b, direction: "receive" });
  expect(
    await rejection(meetings("bob").reserve(b, "subscribe", { ...b, trackIds: [trackId] })),
  ).toBeInstanceOf(ConflictError);
  const replacement = await meetings("bob").reserve(b, "connect", undefined, "receive");
  const current = { ...b, connectionId: replacement.connection.id };
  await meetings("bob").finish(current, replacement.operationId, [], false, "receive");
  expect(
    await rejection(
      meetings("bob").reserve(current, "subscribe", { ...current, trackIds: [trackId] }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      meetings("bob").reserve(current, "subscribe", {
        ...current,
        trackIds: [crypto.randomUUID()],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await meetings("bob").heartbeat({ ...current, ...ready });
  const subscribed = await meetings("bob").reserve(current, "subscribe", {
    ...current,
    trackIds: [trackId],
  });
  expect(subscribed.allocations).toHaveLength(1);
  await meetings("bob").attachSession(
    current.connectionId,
    subscribed.operationId,
    "replacement-receiver",
    "test",
  );
  await meetings("bob").finish(
    current,
    subscribed.operationId,
    [{ id: subscribed.allocations[0]!.id, mid: "1" }],
    false,
    "receive",
  );
  await meetings().close({ ...a, direction: "send", trackIds: [trackId] });
  expect(
    await rejection(
      meetings("bob").reserve(current, "subscribe", { ...current, trackIds: [trackId] }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await meetings().snapshot(a.conversationId)).call?.participants).toHaveLength(3);
});

test("snapshot revisions grow with every call change and never run ahead of the state", async () => {
  const conversationId = await channel();
  const version = async () =>
    (await fixture.db.select({ version: meetingCalls.version }).from(meetingCalls))[0]!.version;
  const alice = await meetings().join(conversationId);
  expect(alice.snapshot.call?.revision).toBe(await version());
  const bob = await meetings("bob").join(conversationId);
  const joined = bob.snapshot.call!.revision!;
  expect(joined).toBeGreaterThan(alice.snapshot.call!.revision!);
  expect(joined).toBe(await version());
  const input = {
    sources: { microphone: false, camera: false, screen: false },
    organizationId: fixture.orgA,
    conversationId,
    callId: alice.snapshot.call!.id,
    participantId: alice.participantId,
  };
  const send = await meetings().reserve(input, "connect", undefined, "send");
  const a = { ...input, connectionId: send.connection.id };
  await meetings().finish(a, send.operationId, [], false);
  const demanded = await meetings("bob").heartbeat({
    ...input,
    participantId: bob.participantId,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: alice.participantId, kind: "audio" }],
  });
  const demandRevision = demanded.call!.revision!;
  expect(demandRevision).toBeGreaterThan(joined);
  expect(demandRevision).toBe(await version());
  const reserved = await publication(a);
  await meetings().finish(
    a,
    reserved.operationId,
    [{ id: reserved.allocations[0]!.id, mid: "0" }],
    false,
  );
  const recorded = recordQueries();
  const active = await createMeetingRepository(recorded.db, {
    userId: "bob",
    organizationId: fixture.orgA,
  }).snapshot(conversationId);
  expect(active.call?.tracks).toHaveLength(1);
  expect(active.call!.revision!).toBeGreaterThan(demandRevision);
  expect(active.call!.revision).toBe(await version());
  const callRead = recorded.queries.findIndex((query) => query.includes('from "meeting_calls"'));
  const stateRead = recorded.queries.findIndex((query) =>
    query.includes('from "meeting_endpoints"'),
  );
  expect(callRead).toBeGreaterThanOrEqual(0);
  expect(callRead).toBeLessThan(stateRead);
});

test("a withheld publication is listed and pullable only after its own publisher reports it sending", async () => {
  const { a, b } = await joinedPair();
  const presence = { receiveAudio: true, receiveVideo: false, receiveScreen: false };
  const ready = {
    ...b,
    ...presence,
    demands: [{ participantId: a.participantId, kind: "audio" as const }],
  };
  await meetings("bob").heartbeat(ready);
  const reserved = await meetings().reserve(
    a,
    "publish",
    {
      ...a,
      sessionDescription: { type: "offer", sdp: "test" },
      tracks: [{ kind: "audio", mid: "0" }],
    },
    undefined,
    undefined,
    [{ mid: "0", trackName: "mic" }],
    true,
  );
  const trackId = reserved.allocations[0]!.id;
  await meetings().attachSession(a.connectionId, reserved.operationId, "publisher", "test");
  await meetings().finish(a, reserved.operationId, [{ id: trackId, mid: "0" }], false);
  const pull = [{ sessionId: "publisher", trackName: "mic" }];
  const hidden = await meetings("bob").snapshot(a.conversationId);
  expect(hidden.call?.tracks).toEqual([]);
  expect(await rejection(meetings("bob").resolvePublications(b, pull))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(meetings("bob").reserve(b, "subscribe", { ...b, trackIds: [trackId] })),
  ).toBeInstanceOf(ConflictError);

  await meetings("bob").heartbeat({ ...ready, sending: ["mic"] });
  expect((await meetings("bob").snapshot(a.conversationId)).call?.tracks).toEqual([]);
  const released = await meetings().heartbeat({
    ...a,
    ...presence,
    demands: [],
    sending: ["mic", "unknown"],
  });
  expect(released.call?.tracks).toEqual([
    expect.objectContaining({ id: trackId, participantId: a.participantId }),
  ]);
  expect(released.call!.revision!).toBeGreaterThan(hidden.call!.revision!);
  expect(await meetings("bob").resolvePublications(b, pull)).toEqual([
    expect.objectContaining({ id: trackId }),
  ]);
  expect(
    (await meetings("bob").reserve(b, "subscribe", { ...b, trackIds: [trackId] })).allocations,
  ).toHaveLength(1);
});

test("presence writes keep the participant snapshot in stable join order", async () => {
  const { a, b } = await joinedPair();
  for (const userId of ["alice", "bob", "alice", "bob"]) {
    const participant = userId === "alice" ? a : b;
    await meetings(userId).heartbeat({
      ...participant,
      receiveAudio: false,
      receiveVideo: false,
      receiveScreen: false,
      demands: [],
    });
    expect(
      (await meetings().snapshot(a.conversationId)).call?.participants.map((p) => p.id),
    ).toEqual([a.participantId, b.participantId]);
  }
});
