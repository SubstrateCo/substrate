import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { measureDatabaseWork } from "../../measurement";
import { member, user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { meetingMembers } from "./access";
import {
  callState,
  createMeetingRepository,
  finishMeetingCleanup,
  hasMeetingWork,
  meetingCleanupWork,
  sweepMeetingState,
} from "./repository";
import { createMeetingRingRepository } from "./rings/rings";
import { meetingRings } from "./rings/rings.schema";
import { meetingCalls, meetingConnections, meetingEndpoints, meetingTracks } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const identity = { userId: "alice", organizationId: f.orgA };

async function started(emails = ["bob@example.com"]) {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Read budgets",
    private: true,
    emails,
  });
  const meetings = createMeetingRepository(f.db, identity);
  await meetings.enable(channel.id);
  const joined = await meetings.join(channel.id);
  // Budgets here are for a call after its start rings end; pending rings widen the member scope.
  await f.db.delete(meetingRings).where(eq(meetingRings.callId, joined.snapshot.call!.id));
  return {
    sources: { microphone: false, camera: false, screen: false },
    organizationId: f.orgA,
    conversationId: channel.id,
    callId: joined.snapshot.call!.id,
    participantId: joined.participantId,
  };
}

test("snapshot reads only presentation state and retains current membership", async () => {
  const input = await started();
  const recorded = recordQueries();
  const snapshot = await createMeetingRepository(recorded.db, identity).snapshot(
    input.conversationId,
  );
  expect(snapshot.call?.participants.map((participant) => participant.actorId)).toEqual([f.alice]);
  expect(recorded.queries).toHaveLength(7);
  expect(recorded.queries.some((query) => query.includes('from "meeting_connections"'))).toBe(
    false,
  );
  expect(
    recorded.queries.filter((query) => query.includes('from "messaging_conversations"')),
  ).toHaveLength(2);
});

test("a heartbeat that changes nothing renews presence without reconciling the call twice", async () => {
  const input = await started();
  const bob = await f.forSession("bob");
  const second = await bob.meetings.join(input.conversationId);
  const heartbeat = {
    ...input,
    participantId: second.result.participantId,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: input.participantId, kind: "audio" as const }],
  };
  await bob.meetings.heartbeat(heartbeat);
  // Alice publishes her microphone on a send connection.
  const [connection] = await f.db
    .insert(meetingConnections)
    .values({
      organizationId: f.orgA,
      endpointId: input.participantId,
      direction: "send",
      providerSessionId: "alice-session",
    })
    .returning();
  const [track] = await f.db
    .insert(meetingTracks)
    .values({
      organizationId: f.orgA,
      endpointId: input.participantId,
      connectionId: connection!.id,
      kind: "audio",
      state: "active",
      providerTrackName: "alice-microphone",
    })
    .returning();
  const before = new Date();
  const steady = await measureDatabaseWork(() => bob.meetings.heartbeat(heartbeat));
  expect(steady.result.hints).toEqual([]);
  expect(
    steady.result.result.call?.participants.find((p) => p.id === second.result.participantId),
  ).toMatchObject({ receiveAudio: true, receiveVideo: false });
  // Alice publishes audio because Bob asks for it.
  expect(
    steady.result.result.call?.participants.find((p) => p.id === input.participantId)?.publishKinds,
  ).toEqual(["audio"]);
  expect(steady.result.result.call?.tracks).toEqual([
    {
      id: track!.id,
      participantId: input.participantId,
      kind: "audio",
      media: { sessionId: "alice-session", trackName: "alice-microphone", location: "remote" },
    },
  ]);
  const [renewed] = await f.db
    .select({ heartbeatAt: meetingEndpoints.heartbeatAt })
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, second.result.participantId));
  expect(renewed!.heartbeatAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  // Was 15: a second reconcile read the connections and the pending rings again, and the
  // snapshot read the connections a third time. Then 12, until the call's endpoints, tracks,
  // demands and connections came in one statement.
  expect(steady.statements).toBe(9);
});

test("a heartbeat that lists a publication hints only the call and costs one write", async () => {
  const input = await started();
  const alice = await f.forSession("alice");
  // Bob listens to Alice, so her microphone stays open once it is listed.
  const bob = await f.forSession("bob");
  const second = await bob.meetings.join(input.conversationId);
  await bob.meetings.heartbeat({
    ...input,
    participantId: second.result.participantId,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: input.participantId, kind: "audio" }],
  });
  const [connection] = await f.db
    .insert(meetingConnections)
    .values({
      organizationId: f.orgA,
      endpointId: input.participantId,
      direction: "send",
      providerSessionId: "alice-session",
    })
    .returning();
  await f.db.insert(meetingTracks).values({
    organizationId: f.orgA,
    endpointId: input.participantId,
    connectionId: connection!.id,
    kind: "audio",
    state: "active",
    providerTrackName: "alice-microphone",
    awaitingMedia: true,
  });
  const heartbeat = {
    ...input,
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
    sending: ["alice-microphone"],
  };
  const released = await measureDatabaseWork(() => alice.meetings.heartbeat(heartbeat));
  expect(released.result.hints).toEqual([
    { audience: ["conversation", input.conversationId], domain: "meetings", scope: "call" },
  ]);
  const [track] = await f.db
    .select({ awaitingMedia: meetingTracks.awaitingMedia })
    .from(meetingTracks)
    .where(eq(meetingTracks.connectionId, connection!.id));
  expect(track?.awaitingMedia).toBe(false);
  // A plain renewal plus the release UPDATE and its hint's outbox row. Was 16: it also ran a second
  // reconcile, which does not read whether a publication is listed.
  expect(released.statements).toBe(11);
  const again = await measureDatabaseWork(() => alice.meetings.heartbeat(heartbeat));
  expect(again.result.hints).toEqual([]);
  expect(again.statements).toBe(9);
});

test("closed tracks of a long call stay out of call state, and closing one again still works", async () => {
  const input = await started();
  const alice = await f.forSession("alice");
  const [connection] = await f.db
    .insert(meetingConnections)
    .values({
      organizationId: f.orgA,
      endpointId: input.participantId,
      direction: "send",
      providerSessionId: "alice-session",
    })
    .returning();
  // Fifty camera toggles leave fifty closed publications.
  const closed = await f.db
    .insert(meetingTracks)
    .values(
      Array.from({ length: 50 }, () => ({
        organizationId: f.orgA,
        endpointId: input.participantId,
        connectionId: connection!.id,
        kind: "video" as const,
        state: "closed" as const,
      })),
    )
    .returning();
  const [call] = await f.db.select().from(meetingCalls).where(eq(meetingCalls.id, input.callId));
  expect((await callState(f.db, call!)).tracks).toEqual([]);
  expect((await callState(f.db, call!, true)).tracks).toHaveLength(50);
  const close = await alice.meetings.close({
    ...input,
    connectionId: connection!.id,
    direction: "send",
    trackIds: [closed[0]!.id],
  });
  expect(close.hints).toEqual([]);
});

test("call checks read only the call's people, not every member of a large channel", async () => {
  const emails = ["bob@example.com"];
  for (let index = 0; index < 25; index++) {
    const id = `listener-${index}`;
    await f.db
      .insert(user)
      .values({ id, name: id, email: `${id}@example.com`, emailVerified: true });
    await f.db.insert(member).values({ id, userId: id, organizationId: f.orgA, role: "member" });
    await ensureHumanActor(f.db, { userId: id, organizationId: f.orgA });
    emails.push(`${id}@example.com`);
  }
  const input = await started(emails);
  const bob = await f.forSession("bob");
  const second = await bob.meetings.join(input.conversationId);
  const all = await meetingMembers(f.db, input.conversationId);
  expect(all).toHaveLength(27);
  // Carol is no participant: the scope holds the viewer, and Alice (host) and Bob (in the call).
  const scoped = await meetingMembers(f.db, input.conversationId, {
    actorIds: [all.find((person) => person.userId === "listener-0")!.actorId],
    callId: input.callId,
  });
  expect(new Set(scoped.map((person) => person.userId))).toEqual(
    new Set(["alice", "bob", "listener-0"]),
  );
  // The snapshot and a heartbeat still see both participants with their names.
  const snapshot = await bob.meetings.snapshot(input.conversationId);
  expect(new Set(snapshot.call?.participants.map((p) => p.displayName))).toEqual(
    new Set(["Alice", "Bob"]),
  );
  const beat = await bob.meetings.heartbeat({
    ...input,
    participantId: second.result.participantId,
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
  });
  expect(beat.result.call?.participants).toHaveLength(2);
});

test("cleanup batches tracks without mixing connections or including closed tracks", async () => {
  const input = await started();
  const empty = recordQueries();
  expect(await meetingCleanupWork(empty.db, { callId: input.callId })).toEqual([]);
  expect(empty.queries).toHaveLength(1);
  const connections = await f.db
    .insert(meetingConnections)
    .values(
      Array.from({ length: 4 }, (_, index) => ({
        organizationId: f.orgA,
        endpointId: input.participantId,
        direction: "send" as const,
        retiredAt: new Date(),
        providerSessionId: `cleanup-${index}`,
      })),
    )
    .returning();
  for (const connection of connections) {
    await f.db.insert(meetingTracks).values([
      {
        organizationId: f.orgA,
        endpointId: input.participantId,
        connectionId: connection.id,
        kind: "audio",
        state: "closing",
      },
      {
        organizationId: f.orgA,
        endpointId: input.participantId,
        connectionId: connection.id,
        kind: "video",
        state: "closed",
      },
    ]);
  }
  const recorded = recordQueries();
  const work = await meetingCleanupWork(recorded.db, { callId: input.callId });
  expect(work).toHaveLength(4);
  for (const item of work) {
    expect(item.tracks).toHaveLength(1);
    expect(item.tracks[0]).toMatchObject({
      connectionId: item.connection.id,
      state: "closing",
      kind: "audio",
    });
  }
  expect(recorded.queries).toHaveLength(2);
  recorded.queries.length = 0;
  const single = await meetingCleanupWork(recorded.db, connections[0]!.id);
  expect(single).toHaveLength(1);
  expect(single[0]?.tracks).toMatchObject([{ connectionId: connections[0]!.id, state: "closing" }]);
  expect(recorded.queries).toHaveLength(2);
  recorded.queries.length = 0;
  const limited = await meetingCleanupWork(recorded.db, { callId: input.callId }, 2);
  expect(limited).toHaveLength(2);
  expect(
    limited.every((item) =>
      item.tracks.every((track) => track.connectionId === item.connection.id),
    ),
  ).toBe(true);
  expect(recorded.queries).toHaveLength(2);
});

for (const count of [1, 4]) {
  test(`ring creation reconciles ${count} pending invitations under its existing call claim`, async () => {
    const targets = [];
    for (let index = 0; index <= count; index++) {
      const id = `target-${index}`;
      const email = `${id}@example.com`;
      await f.db.insert(user).values({ id, name: id, email, emailVerified: true });
      await f.db.insert(member).values({
        id,
        userId: id,
        organizationId: f.orgA,
        role: "member",
      });
      const actor = await ensureHumanActor(f.db, { userId: id, organizationId: f.orgA });
      targets.push({ email, actorId: actor.entityId });
    }
    const input = await started(targets.map((target) => target.email));
    const rings = createMeetingRingRepository(f.db, identity);
    for (const target of targets.slice(0, count)) {
      await rings.create({
        ...input,
        targetActorId: target.actorId,
        requestId: crypto.randomUUID(),
      });
    }
    const recorded = recordQueries();
    const created = await createMeetingRingRepository(recorded.db, identity).create({
      ...input,
      targetActorId: targets[count]!.actorId,
      requestId: crypto.randomUUID(),
    });
    expect(created).toMatchObject({ state: "pending", targetActorId: targets[count]!.actorId });
    const listed = await rings.list(input);
    expect(listed.rings).toHaveLength(count + 1);
    expect(listed.rings.every((ring) => ring.state === "pending")).toBe(true);
    expect(recorded.queries).toHaveLength(11 + count);
    expect(
      recorded.queries.filter((query) => query.includes('from "messaging_conversations"')),
    ).toHaveLength(2 + count);
  });
}

test("ring history loads visibility per call after reconciliation", async () => {
  const input = await started();
  const rings = createMeetingRingRepository(f.db, identity);
  const target = createMeetingRingRepository(f.db, { ...identity, userId: "bob" });
  const ids = [];
  for (let index = 0; index < 3; index++) {
    const ring = await rings.create({
      ...input,
      targetActorId: f.bob,
      requestId: crypto.randomUUID(),
    });
    await target.respond({ organizationId: f.orgA, ringId: ring.id, response: "declined" });
    ids.push(ring.id);
  }
  const recorded = recordQueries();
  const result = await createMeetingRingRepository(recorded.db, identity).list(input);
  expect(result.rings.map((ring) => ring.id).sort()).toEqual(ids.sort());
  expect(
    result.rings.every((ring) => ring.state === "declined" && ring.callerDisplayName === "Alice"),
  ).toBe(true);
  expect(recorded.queries).toHaveLength(6);
  expect(recorded.queries.some((query) => query.includes('from "meeting_endpoints"'))).toBe(false);
});

test("closing multiple publications emits the conversation hint with one endpoint lookup", async () => {
  const input = await started();
  const [connection] = await f.db
    .insert(meetingConnections)
    .values({
      organizationId: f.orgA,
      endpointId: input.participantId,
      direction: "send",
      retiredAt: new Date(),
      providerSessionId: "closing",
    })
    .returning();
  const tracks = await f.db
    .insert(meetingTracks)
    .values(
      (["audio", "video", "screen"] as const).map((kind) => ({
        organizationId: f.orgA,
        endpointId: input.participantId,
        connectionId: connection!.id,
        kind,
        state: "active" as const,
      })),
    )
    .returning();
  const recorded = recordQueries();
  const result = await finishMeetingCleanup(recorded.db, connection!.id, [], true);
  expect(result.hints).toEqual([
    { audience: ["conversation", input.conversationId], domain: "meetings", scope: "call" },
  ]);
  expect(
    recorded.queries.filter(
      (query) =>
        query.startsWith("select") &&
        query.includes('"conversation_id"') &&
        query.includes('inner join "meeting_endpoints"') &&
        !query.includes('inner join "meeting_connections"'),
    ),
  ).toHaveLength(1);
  const closed = await f.db.select().from(meetingTracks);
  expect(closed.map((track) => track.id).sort()).toEqual(tracks.map((track) => track.id).sort());
  expect(closed.every((track) => track.state === "closed")).toBe(true);
});

test("workspace session empty ring inbox avoids transactions, and pending list and respond stay bounded", async () => {
  const targets = [];
  for (let index = 0; index < 4; index++) {
    const id = `ring-budget-${index}`;
    const email = `${id}@example.com`;
    await f.db.insert(user).values({ id, name: id, email, emailVerified: true });
    await f.db.insert(member).values({
      id,
      userId: id,
      organizationId: f.orgA,
      role: "member",
    });
    const actor = await ensureHumanActor(f.db, { userId: id, organizationId: f.orgA });
    targets.push({ id, email, actorId: actor.entityId });
  }
  const input = await started(targets.map((target) => target.email));
  const bob = await f.forSession("bob");
  const alice = await f.forSession("alice");
  const emptyInbox = await measureDatabaseWork(() => bob.meetingRings.inbox());
  expect(emptyInbox.result.result).toEqual({ rings: [] });
  expect(emptyInbox.result.hints).toEqual([]);
  expect(emptyInbox.statements).toBe(1);

  const first = await alice.meetingRings.create({
    ...input,
    targetActorId: targets[0]!.actorId,
    requestId: crypto.randomUUID(),
  });
  const listOne = await measureDatabaseWork(() => alice.meetingRings.list(input));
  expect(listOne.result.result.rings).toHaveLength(1);
  for (const target of targets.slice(1)) {
    await alice.meetingRings.create({
      ...input,
      targetActorId: target.actorId,
      requestId: crypto.randomUUID(),
    });
  }
  const listFour = await measureDatabaseWork(() => alice.meetingRings.list(input));
  expect(listFour.result.result.rings).toHaveLength(4);
  expect(listFour.statements).toBe(listOne.statements);
  expect(listFour.statements).toBeLessThanOrEqual(10);

  const targetSession = await f.forSession(targets[0]!.id);
  const responded = await measureDatabaseWork(() =>
    targetSession.meetingRings.respond({
      organizationId: f.orgA,
      ringId: first.result.id,
      response: "declined",
    }),
  );
  expect(responded.result.result).toMatchObject({ id: first.result.id, state: "declined" });
  expect(responded.statements).toBeLessThanOrEqual(11);
});

test("one meeting work probe finds each kind of sweep and cleanup work, and none when idle", async () => {
  await f.verifyEmails();
  const all = { turnCleanup: true, mediaCleanup: true };
  const idle = await measureDatabaseWork(() => hasMeetingWork(f.db, all));
  expect(idle).toMatchObject({ result: false, statements: 1 });

  const input = await started();
  expect(await hasMeetingWork(f.db, all)).toBe(true);
  const ring = await (
    await f.forSession("alice")
  ).meetingRings.create({ ...input, targetActorId: f.bob, requestId: crypto.randomUUID() });
  await f.db
    .update(meetingCalls)
    .set({ endedAt: new Date() })
    .where(eq(meetingCalls.id, input.callId));
  expect(await hasMeetingWork(f.db, all)).toBe(true);
  await f.db
    .update(meetingRings)
    .set({ state: "cancelled", resolvedAt: new Date() })
    .where(eq(meetingRings.id, ring.result.id));
  expect(await hasMeetingWork(f.db, all)).toBe(false);

  await f.db
    .update(meetingEndpoints)
    .set({ endedAt: new Date(), turnUsername: "relay-user" })
    .where(eq(meetingEndpoints.id, input.participantId));
  expect(await hasMeetingWork(f.db, all)).toBe(true);
  expect(await hasMeetingWork(f.db, { ...all, turnCleanup: false })).toBe(false);
  await f.db
    .update(meetingEndpoints)
    .set({ turnUsername: null })
    .where(eq(meetingEndpoints.id, input.participantId));

  await f.db.insert(meetingConnections).values({
    organizationId: f.orgA,
    endpointId: input.participantId,
    direction: "send",
    retiredAt: new Date(),
    providerSessionId: "retired-session",
  });
  expect(await hasMeetingWork(f.db, all)).toBe(true);
  expect(await hasMeetingWork(f.db, { ...all, mediaCleanup: false })).toBe(false);
  await f.db
    .update(meetingConnections)
    .set({ cleanupAt: new Date(Date.now() + 60_000) })
    .where(eq(meetingConnections.providerSessionId, "retired-session"));
  expect(await hasMeetingWork(f.db, all)).toBe(false);
});

test("meeting sweep skips idle transactions, avoids duplicate live ring reconciliation, and still sweeps ended-call rings", async () => {
  await f.verifyEmails();
  const idle = await measureDatabaseWork(async () => {
    for await (const _ of sweepMeetingState(f.db)) {
      // Drain generator.
    }
  });
  expect(idle.statements).toBeLessThanOrEqual(2);

  const input = await started();
  const alice = await f.forSession("alice");
  const created = await alice.meetingRings.create({
    ...input,
    targetActorId: f.bob,
    requestId: crypto.randomUUID(),
  });
  const live = await measureDatabaseWork(async () => {
    for await (const _ of sweepMeetingState(f.db)) {
      // Drain generator.
    }
  });
  expect(live.statements).toBeLessThanOrEqual(12);
  expect((await (await f.forSession("bob")).meetingRings.inbox()).result.rings).toHaveLength(1);

  await f.db
    .update(meetingCalls)
    .set({ endedAt: new Date() })
    .where(eq(meetingCalls.id, input.callId));
  const hints = [];
  for await (const committed of sweepMeetingState(f.db)) hints.push(...committed.hints);
  expect(hints).toEqual(
    expect.arrayContaining([
      { audience: ["actor", f.orgA, f.bob], domain: "meetings" },
      { audience: ["actor", f.orgA, f.alice], domain: "meetings" },
    ]),
  );
  expect((await (await f.forSession("bob")).meetingRings.inbox()).result.rings).toEqual([]);
  expect(
    (await alice.meetingRings.list(input)).result.rings.find(
      (ring) => ring.id === created.result.id,
    )?.state,
  ).toBe("cancelled");
});
