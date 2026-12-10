import { createDatabase } from "../../client";
import { rootEntityValues } from "../../core/entities/identity";
import { AccessDeniedError } from "../../errors";
import { createRepositories } from "../../repositories";
import {
  actors,
  entities,
  entityGrants,
  idempotentRequests,
  member,
  meetingConnections,
  meetingEndpoints,
  meetingRings,
  messagingParticipants,
  realtimeOutbox,
  user,
} from "../../schema";
import { discardEffects } from "../../testing/database/connection";
import { setupDatabase } from "../../testing/database/database";
import { testDatabaseURL } from "../../testing/database/environment";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("twelve participants, snapshot observers, ringing and atomic revocation complete under contention", async () => {
  const connection = createDatabase({
    connectionString: testDatabaseURL().href,
    maxConnections: 24,
  });
  const db = discardEffects(connection.db);
  try {
    const added = Array.from({ length: 12 }, (_, i) => ({
      userId: `meeting-${i}`,
      entityId: crypto.randomUUID(),
      organizationId: f.orgA,
    }));
    await db.insert(user).values(
      added.map((a) => ({
        id: a.userId,
        name: a.userId,
        email: `${a.userId}@example.com`,
        emailVerified: true,
      })),
    );
    await db.insert(member).values(
      added.map((a) => ({
        id: a.userId,
        userId: a.userId,
        organizationId: f.orgA,
        role: "member",
      })),
    );
    await db
      .insert(entities)
      .values(added.map((a) => rootEntityValues(f.orgA, "actor", a.entityId)));
    await db.insert(actors).values(added.map((a) => ({ ...a, type: "human" as const })));
    await db.insert(entityGrants).values(
      added.map((a) => ({
        entityId: a.entityId,
        actorEntityId: a.entityId,
        organizationId: f.orgA,
        level: "owner" as const,
      })),
    );
    await f.verifyEmails();
    const session = (userId: string) =>
      createRepositories(db).forSession({ userId, organizationId: f.orgA });
    const host = await session("alice");
    const channel = await host.messaging.createConversation({
      kind: "channel",
      name: "High contention",
      private: true,
      emails: ["bob@example.com", ...added.map((a) => `${a.userId}@example.com`)],
    });
    const conversationId = channel.result.id;
    await host.meetings.enable(conversationId);
    type Repositories = Awaited<ReturnType<typeof session>>;
    const participants: {
      repositories: Repositories;
      joined: Awaited<ReturnType<Repositories["meetings"]["join"]>>["result"];
    }[] = [];
    for (const userId of ["alice", ...added.slice(0, 11).map((a) => a.userId), "bob"]) {
      const repositories = await session(userId);
      const { result: joined } = await repositories.meetings.join(conversationId);
      participants.push({ repositories, joined });
    }
    const callId = participants[0]!.joined.snapshot.call!.id;
    const heartbeat = (p: (typeof participants)[number]) => ({
      sources: { microphone: false, camera: false, screen: false },
      organizationId: f.orgA,
      conversationId,
      callId,
      participantId: p.joined.participantId,
      receiveAudio: false,
      receiveVideo: false,
      receiveScreen: false,
      demands: [],
    });
    const bob = participants.at(-1)!;
    const { result: allocation } = await bob.repositories.meetings.reserve(
      heartbeat(bob),
      "connect",
      undefined,
      "send",
    );
    await bob.repositories.meetings.attachSession(
      allocation.connection.id,
      allocation.operationId,
      "cleanup-survives-contention",
      "test",
    );
    await bob.repositories.meetings.finish(
      { ...heartbeat(bob), connectionId: allocation.connection.id },
      allocation.operationId,
      [],
      false,
      "send",
    );
    const before = await db.select().from(realtimeOutbox);
    const ringInput = {
      ...heartbeat(participants[0]!),
      targetActorId: added[11]!.entityId,
      requestId: crypto.randomUUID(),
    };
    for (let round = 0; round < 3; round++) {
      await Promise.all([
        ...participants.slice(0, 12).map((p) => p.repositories.meetings.heartbeat(heartbeat(p))),
        ...Array.from({ length: 6 }, () => host.meetings.snapshot(conversationId)),
        host.meetingRings.create(ringInput),
      ]);
    }
    const results = await Promise.all([
      ...participants.slice(0, 12).map((p) => p.repositories.meetings.heartbeat(heartbeat(p))),
      ...Array.from({ length: 6 }, () => host.meetings.snapshot(conversationId)),
      host.meetingRings.create(ringInput),
      host.messaging.removeMember(conversationId, f.bob),
    ]);
    expect(results.at(-1)).toMatchObject({ result: { removed: true, accessRevoked: true } });
    expect(
      (await host.meetings.snapshot(conversationId)).call?.participants.map((p) => p.id),
    ).toEqual(participants.slice(0, 12).map((p) => p.joined.participantId));
    expect(await rejection(bob.repositories.meetings.heartbeat(heartbeat(bob)))).toBeInstanceOf(
      AccessDeniedError,
    );
    const [endpoint] = await db
      .select()
      .from(meetingEndpoints)
      .where(eq(meetingEndpoints.id, bob.joined.participantId));
    expect(endpoint?.endedAt).toBeInstanceOf(Date);
    const [media] = await db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, allocation.connection.id));
    expect(media?.retiredAt).toBeInstanceOf(Date);
    expect(media?.providerSessionId).toBe("cleanup-survives-contention");
    const [removed] = await db
      .select()
      .from(messagingParticipants)
      .where(
        and(
          eq(messagingParticipants.conversationId, conversationId),
          eq(messagingParticipants.actorEntityId, f.bob),
        ),
      );
    expect(removed?.leftAt).toBeInstanceOf(Date);
    // The start rang everyone; repeated rings to the one person still away reuse that ring.
    expect(
      await db
        .select()
        .from(meetingRings)
        .where(
          and(
            eq(meetingRings.callId, callId),
            eq(meetingRings.targetActorEntityId, ringInput.targetActorId),
          ),
        ),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(idempotentRequests)
        .where(
          and(
            eq(idempotentRequests.requestId, ringInput.requestId),
            eq(idempotentRequests.operation, "meetings.ring"),
          ),
        ),
    ).toHaveLength(1);
    const after = await db.select().from(realtimeOutbox);
    // Only the removal commits hints: the start already rang this person, so no ring changed.
    expect(after).toHaveLength(before.length + 1);
    const changes = after
      .filter((row) => !before.some((old) => old.id === row.id))
      .flatMap((row) => row.changes);
    expect(changes.filter((hint) => hint.domain === "meetings")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ audience: ["conversation", conversationId], domain: "meetings" }),
      ]),
    );
    expect(
      changes.some(
        (hint) =>
          hint.domain === "meetings" &&
          hint.audience[0] === "actor" &&
          hint.audience[2] === added[11]!.entityId,
      ),
    ).toBe(false);
  } finally {
    await connection.db.$client.end({ timeout: 5 });
  }
}, 30_000);
