import { organizationConnections } from "../../../core/connections/schema";
import { commit } from "../../../core/effects";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { idempotentRequests, realtimeOutbox } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messagingParticipants } from "../../messaging/schema";
import { createMeetingRepository } from "../repository";
import { meetingCalls, meetingEndpoints } from "../schema";
import { withCompetingMeetingHeartbeat } from "../test-support";
import { createMeetingRingRepository, reconcileMeetingRings } from "./rings";
import { meetingRings } from "./rings.schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const meetings = (userId = "alice", organizationId = f.orgA) =>
  createMeetingRepository(f.db, { userId, organizationId });
const rings = (userId = "alice", organizationId = f.orgA) =>
  createMeetingRingRepository(f.db, { userId, organizationId });

async function started(emails = ["bob@example.com"]) {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Private meeting",
    private: true,
    emails,
  });
  const joined = await meetings().join(channel.id);
  await f.db.delete(meetingRings).where(eq(meetingRings.callId, joined.snapshot.call!.id));
  return {
    organizationId: f.orgA,
    conversationId: channel.id,
    callId: joined.snapshot.call!.id,
    participantId: joined.participantId,
    targetActorId: f.bob,
    requestId: crypto.randomUUID(),
  };
}

test("a ring is an invitation, not admission or a channel grant", async () => {
  const input = await started();
  const before = await f.db.select().from(messagingParticipants);
  const ring = await rings().create(input);
  expect(ring).toMatchObject({
    state: "pending",
    targetActorId: f.bob,
    callerDisplayName: "Alice",
  });
  expect(Date.parse(ring.expiresAt) - Date.parse(ring.createdAt)).toBeGreaterThan(29_000);
  expect((await rings("bob").inbox()).rings.map((r) => r.id)).toEqual([ring.id]);
  expect(await f.db.select().from(messagingParticipants)).toEqual(before);
  const response = { organizationId: f.orgA, ringId: ring.id, response: "accepted" as const };
  const accepted = await rings("bob").respond(response);
  expect(accepted).toMatchObject({ state: "accepted", callerDisplayName: "Alice" });
  expect(await rings("bob").respond(response)).toEqual(accepted);
  expect(await f.db.select().from(meetingEndpoints)).toHaveLength(1);
  const joined = await meetings("bob").join(input.conversationId);
  expect(joined.snapshot.call?.participants.map((p) => p.actorId)).toContain(f.bob);
  expect((await rings("bob").inbox()).rings).toEqual([]);
});

test("retries keep the ring and deadline; deliberate re-ring requires a new request ID", async () => {
  const input = await started();
  const ring = await rings().create(input);
  expect(await rings().create(input)).toEqual(ring);
  const duplicate = await rings().create({ ...input, requestId: crypto.randomUUID() });
  expect(duplicate.id).toBe(ring.id);
  expect(duplicate.expiresAt).toBe(ring.expiresAt);
  await rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "declined" });
  expect(await rings().create(input)).toMatchObject({ id: ring.id, state: "declined" });
  const fresh = await rings().create({ ...input, requestId: crypto.randomUUID() });
  expect(fresh.id).not.toBe(ring.id);
  expect(fresh.state).toBe("pending");
  expect(await f.db.select().from(meetingRings)).toHaveLength(2);
});

test("ring creation serializes with heartbeat contention with one ring and one request receipt", async () => {
  const input = await started();
  const before = await f.db.select().from(realtimeOutbox);
  const heartbeat = {
    sources: { microphone: false, camera: false, screen: false },
    ...input,
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
  };
  const created = await withCompetingMeetingHeartbeat(
    f.db,
    { userId: "alice", organizationId: f.orgA },
    heartbeat,
    () =>
      commit(f.db, (tx) =>
        createMeetingRingRepository(tx, {
          userId: "alice",
          organizationId: f.orgA,
        }).create(input),
      ),
  );
  expect(created.result.state).toBe("pending");
  expect(await rings().create(input)).toEqual(created.result);
  const stored = await f.db.select().from(meetingRings);
  expect(stored).toHaveLength(1);
  expect(stored[0]?.id).toBe(created.result.id);
  const receipts = await f.db
    .select()
    .from(idempotentRequests)
    .where(
      and(
        eq(idempotentRequests.requestId, input.requestId),
        eq(idempotentRequests.operation, "meetings.ring"),
      ),
    );
  expect(receipts).toHaveLength(1);
  expect(receipts[0]?.result).toEqual({ ringId: created.result.id });
  expect(await f.db.select().from(realtimeOutbox)).toHaveLength(before.length + 1);
  expect(created.hints).toEqual(
    expect.arrayContaining([
      { audience: ["actor", f.orgA, f.bob], domain: "meetings" },
      { audience: ["actor", f.orgA, f.alice], domain: "meetings" },
    ]),
  );
});

test("ring response serializes with heartbeat contention without changing a terminal decision", async () => {
  const input = await started();
  const ring = await rings().create(input);
  const response = { organizationId: f.orgA, ringId: ring.id, response: "declined" as const };
  const declined = await withCompetingMeetingHeartbeat(
    f.db,
    { userId: "alice", organizationId: f.orgA },
    {
      ...input,
      sources: { microphone: false, camera: false, screen: false },
      receiveAudio: false,
      receiveVideo: false,
      receiveScreen: false,
      demands: [],
    },
    () => rings("bob").respond(response),
  );
  expect(declined).toMatchObject({ id: ring.id, state: "declined" });
  expect(await rings("bob").respond(response)).toEqual(declined);
  expect(
    await rejection(rings("bob").respond({ ...response, response: "accepted" })),
  ).toBeInstanceOf(ConflictError);
  expect(await f.db.select().from(meetingRings)).toHaveLength(1);
});

test("request IDs cannot be reused with different targets or endpoints", async () => {
  const input = await started();
  await rings().create(input);
  expect(
    await rejection(rings().create({ ...input, participantId: crypto.randomUUID() })),
  ).toBeInstanceOf(ConflictError);
  expect(await f.db.select().from(meetingRings)).toHaveLength(1);
});

test("a rejected creation rolls back its request claim so corrected input can retry", async () => {
  const input = await started();
  expect(
    await rejection(rings().create({ ...input, participantId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  const ring = await rings().create(input);
  expect(ring.state).toBe("pending");
  expect(await f.db.select().from(meetingRings)).toHaveLength(1);
});

test("only the admitted live human caller can ring existing channel participants", async () => {
  const input = await started();
  expect(await rejection(rings("bob").create({ ...input, targetActorId: f.alice }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(rings().create({ ...input, participantId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(rings().create({ ...input, targetActorId: f.outsider }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const agent = createMeetingRingRepository(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  expect(await rejection(agent.create(input))).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(0) })
    .where(eq(meetingEndpoints.id, input.participantId));
  expect(await rejection(rings().create(input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(meetingRings)).toEqual([]);
});

test("non-recipients cannot read, respond to, or cancel another person's ring", async () => {
  const input = await started();
  const ring = await rings().create(input);
  expect(await rings("outsider", f.orgB).inbox()).toEqual({ rings: [] });
  expect(await rejection(rings("outsider", f.orgB).list(input))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      rings().respond({ organizationId: f.orgA, ringId: ring.id, response: "accepted" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(rings("bob").cancel({ ringId: ring.id }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await rings("bob").inbox()).rings.map((r) => r.id)).toEqual([ring.id]);
});

test("a caller removed from the channel can cancel its ring without receiving channel metadata", async () => {
  const input = await started(["outside@example.com", "bob@example.com"]);
  await f.db.update(organizationConnections).set({ approval: "active" });
  const joined = await meetings("outsider", f.orgB).join(input.conversationId);
  const ring = await rings("outsider", f.orgB).create({
    ...input,
    organizationId: f.orgB,
    participantId: joined.participantId,
    targetActorId: f.bob,
  });
  await f.messaging("outsider", f.orgB).leaveConversation(input.conversationId);
  expect(await rings("outsider", f.orgB).cancel({ ringId: ring.id })).toEqual({ ringId: ring.id });
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(stored?.state).toBe("cancelled");
});

test("external rings require active global approval and live channel consent on create and accept", async () => {
  const input = { ...(await started(["outside@example.com"])), targetActorId: f.outsider };
  await f.db.update(organizationConnections).set({ approval: "limited" });
  expect(await rejection(rings().create(input))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(organizationConnections).set({ approval: "active" });
  const ring = await rings().create(input);
  expect((await rings("outsider", f.orgB).inbox()).rings.map((r) => r.id)).toEqual([ring.id]);
  await f.db
    .update(messagingParticipants)
    .set({ consentedAt: null })
    .where(eq(messagingParticipants.actorEntityId, f.outsider));
  expect(
    await rejection(
      rings("outsider", f.orgB).respond({
        organizationId: f.orgB,
        ringId: ring.id,
        response: "accepted",
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rings("outsider", f.orgB).inbox()).toEqual({ rings: [] });
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(stored?.state).toBe("cancelled");
});

test("global connection revocation hides an incoming ring without leaking its labels", async () => {
  const input = { ...(await started(["outside@example.com"])), targetActorId: f.outsider };
  await f.db.update(organizationConnections).set({ approval: "active" });
  const ring = await rings().create(input);
  await f.db.update(organizationConnections).set({ disconnectedAt: new Date() });
  expect(await rings("outsider", f.orgB).inbox()).toEqual({ rings: [] });
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(stored?.state).toBe("cancelled");
});

test("expiry is durable, cannot be accepted, and allows a fresh ring", async () => {
  const input = await started();
  const ring = await rings().create(input);
  await f.db
    .update(meetingRings)
    .set({ expiresAt: new Date(0) })
    .where(eq(meetingRings.id, ring.id));
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
  expect(
    await rejection(
      rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "accepted" }),
    ),
  ).toBeInstanceOf(ConflictError);
  const [expired] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(expired).toMatchObject({ state: "expired", resolvedAt: expect.any(Date) });
  expect((await rings().create({ ...input, requestId: crypto.randomUUID() })).id).not.toBe(ring.id);
});

test("caller leave and rejoin cannot revive a ring from the old endpoint", async () => {
  const input = await started();
  const ring = await rings().create(input);
  await meetings().leave(input);
  await reconcileMeetingRings(f.db, input.callId);
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(stored?.state).toBe("cancelled");
  const rejoined = await meetings().join(input.conversationId);
  expect((await rings("bob").inbox()).rings.map((r) => r.callId)).toEqual([
    rejoined.snapshot.call!.id,
  ]);
  expect(rejoined.snapshot.call!.id).not.toBe(input.callId);
});

test("call end suppresses rings even before physical cleanup", async () => {
  const input = await started();
  const ring = await rings().create(input);
  await f.db
    .update(meetingCalls)
    .set({ endedAt: new Date() })
    .where(eq(meetingCalls.id, input.callId));
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
  expect(
    await rejection(
      rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "accepted" }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await f.db.select().from(meetingRings))[0]?.state).toBe("cancelled");
});

test("a stale caller heartbeat stops ringing without waiting for call cleanup", async () => {
  const input = await started();
  await rings().create(input);
  await f.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(0) })
    .where(eq(meetingEndpoints.id, input.participantId));
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
  expect((await f.db.select().from(meetingRings))[0]?.state).toBe("cancelled");
});

test("joining directly stops a pending incoming ring", async () => {
  const input = await started();
  await rings().create(input);
  await meetings("bob").join(input.conversationId);
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
  expect((await f.db.select().from(meetingRings))[0]?.state).toBe("cancelled");
});

test("participants already present or removed by the host cannot be rung", async () => {
  const input = await started();
  const target = await meetings("bob").join(input.conversationId);
  expect(await rejection(rings().create(input))).toBeInstanceOf(ConflictError);
  await meetings().remove({ ...input, participantId: target.participantId });
  expect(await rejection(rings().create(input))).toBeInstanceOf(ConflictError);
  expect(await f.db.select().from(meetingRings)).toEqual([]);
});

test("concurrent identical retries create one durable ring", async () => {
  const input = await started();
  const results = await Promise.all([rings().create(input), rings().create(input)]);
  expect(results[0].id).toBe(results[1].id);
  expect(await f.db.select().from(meetingRings)).toHaveLength(1);
});

test("accept versus decline is first-writer-wins and never changes terminal state", async () => {
  const input = await started();
  const ring = await rings().create(input);
  const results = await Promise.allSettled([
    rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "accepted" }),
    rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "declined" }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(["accepted", "declined"]).toContain(stored!.state);
  const other = stored!.state === "accepted" ? "declined" : "accepted";
  expect(
    await rejection(
      rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: other }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    (await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id)))[0]?.state,
  ).toBe(stored!.state);
});

test("cancel versus accept cannot resurrect a cancelled ring", async () => {
  const input = await started();
  const ring = await rings().create(input);
  const results = await Promise.allSettled([
    rings().cancel({ ringId: ring.id }),
    rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "accepted" }),
  ]);
  expect(results[0].status).toBe("fulfilled");
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(stored!.state).toBe(results[1].status === "fulfilled" ? "accepted" : "cancelled");
  expect(
    await f.db
      .select()
      .from(meetingRings)
      .where(and(eq(meetingRings.id, ring.id), eq(meetingRings.state, "pending"))),
  ).toEqual([]);
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
});

test("call end fences accept and never leaves a pending ring visible", async () => {
  const input = await started();
  const ring = await rings().create(input);
  const results = await Promise.allSettled([
    meetings().end(input),
    rings("bob").respond({ organizationId: f.orgA, ringId: ring.id, response: "accepted" }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled").length).toBeGreaterThan(0);
  for (const result of results) {
    if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
  }
  const [call] = await f.db.select().from(meetingCalls).where(eq(meetingCalls.id, input.callId));
  if (!call?.endedAt) await meetings().end(input);
  expect(
    (await f.db.select().from(meetingCalls).where(eq(meetingCalls.id, input.callId)))[0]?.endedAt,
  ).toBeInstanceOf(Date);
  expect(await rings("bob").inbox()).toEqual({ rings: [] });
  const [stored] = await f.db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  expect(["accepted", "cancelled"]).toContain(stored!.state);
  expect(await f.db.select().from(meetingEndpoints)).toHaveLength(1);
});
