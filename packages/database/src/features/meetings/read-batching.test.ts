import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { measureDatabaseWork } from "../../measurement";
import { member, user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import {
  createMeetingRepository,
  finishMeetingCleanup,
  meetingCleanupWork,
  sweepMeetingState,
} from "./repository";
import { createMeetingRingRepository } from "./rings/rings";
import { meetingCalls, meetingConnections, meetingTracks } from "./schema";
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
  return {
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
    { audience: ["conversation", input.conversationId], domain: "meetings" },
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
