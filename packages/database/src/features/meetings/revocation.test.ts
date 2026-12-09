import { AccessDeniedError, ConflictError } from "../../errors";
import {
  meetingConnections,
  meetingEndpoints,
  messagingParticipants,
  realtimeOutbox,
} from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { withCompetingMeetingHeartbeat } from "./test-support";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const fixture = setupDatabase();
type Repositories = Awaited<ReturnType<typeof fixture.forSession>>;

async function connectOrganizations(host: Repositories, partner: Repositories) {
  const invitation = await host.connections.invite("outside@example.com");
  await partner.sharing.accept(invitation.result.id);
  const { connections } = await host.connections.list();
  const connection = connections.find((row) => row.partnerOrganizationId === fixture.orgB);
  if (!connection) throw new Error("Missing approved organization connection.");
  return connection.id;
}

async function shareChannel(host: Repositories, conversationId: string) {
  await host.sharing.shareWithOrganization(conversationId, fixture.orgB);
  await host.messaging.addMembers(conversationId, ["outside@example.com"]);
}

async function joinedPublisher(
  host: Repositories,
  publisher: Repositories,
  conversationId: string,
  organizationId: string,
) {
  const { result: owner } = await host.meetings.join(conversationId);
  const { result: participant } = await publisher.meetings.join(conversationId);
  const input = {
    sources: { microphone: false, camera: false, screen: false },
    organizationId,
    conversationId,
    callId: owner.snapshot.call!.id,
    participantId: participant.participantId,
  };
  await host.meetings.heartbeat({
    sources: { microphone: false, camera: false, screen: false },
    organizationId: fixture.orgA,
    conversationId,
    callId: input.callId,
    participantId: owner.participantId,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: input.participantId, kind: "audio" }],
  });
  const { result: reserved } = await publisher.meetings.reserve(
    input,
    "connect",
    undefined,
    "send",
  );
  const media = { ...input, connectionId: reserved.connection.id };
  await publisher.meetings.attachSession(
    media.connectionId,
    reserved.operationId,
    "revoked-publisher-session",
    "test",
  );
  await publisher.meetings.finish(media, reserved.operationId, [], false, "send");
  return media;
}

async function expectRevokedEndpoint(
  publisher: Repositories,
  old: Awaited<ReturnType<typeof joinedPublisher>>,
) {
  const heartbeat = await rejection(
    publisher.meetings.heartbeat({
      ...old,
      receiveAudio: false,
      receiveVideo: false,
      receiveScreen: false,
      demands: [],
    }),
  );
  expect(heartbeat instanceof AccessDeniedError || heartbeat instanceof ConflictError).toBe(true);
  const publication = {
    ...old,
    sessionDescription: { type: "offer" as const, sdp: "test" },
    tracks: [{ kind: "audio" as const, mid: "0" }],
  };
  const media = await rejection(publisher.meetings.reserve(old, "publish", publication));
  expect(media instanceof AccessDeniedError || media instanceof ConflictError).toBe(true);

  const { result: replacement } = await publisher.meetings.join(old.conversationId);
  expect(replacement.participantId).not.toBe(old.participantId);
  expect(replacement.snapshot.call?.participants.map((participant) => participant.id)).toContain(
    replacement.participantId,
  );
  expect(
    replacement.snapshot.call?.participants.map((participant) => participant.id),
  ).not.toContain(old.participantId);
}

test("fresh global approval and channel consent cannot revive an endpoint revoked before the sweep", async () => {
  await fixture.verifyEmails();
  const host = await fixture.forSession("alice");
  const partner = await fixture.forSession("outsider", fixture.orgB);
  const connectionId = await connectOrganizations(host, partner);
  const channel = await host.messaging.createConversation({
    kind: "channel",
    name: "Meeting revocation",
    private: true,
  });
  const conversationId = channel.result.id;
  await host.meetings.enable(conversationId);
  await shareChannel(host, conversationId);
  const old = await joinedPublisher(host, partner, conversationId, fixture.orgB);

  await host.connections.disconnect(connectionId);
  await connectOrganizations(host, partner);
  await shareChannel(host, conversationId);
  // No sweep or meeting request observes the gap before fresh consent is committed.
  await expectRevokedEndpoint(partner, old);
});

test("removing and readding a channel member cannot revive their old meeting endpoint", async () => {
  await fixture.verifyEmails();
  const host = await fixture.forSession("alice");
  const bob = await fixture.forSession("bob");
  const channel = await host.messaging.createConversation({
    kind: "channel",
    name: "Meeting membership",
    private: true,
    emails: ["bob@example.com"],
  });
  const conversationId = channel.result.id;
  await host.meetings.enable(conversationId);
  const old = await joinedPublisher(host, bob, conversationId, fixture.orgA);

  await host.messaging.removeMember(conversationId, fixture.bob);
  await host.messaging.addMembers(conversationId, ["bob@example.com"]);
  // Readdition finishes before the first meeting reconciliation after removal.
  await expectRevokedEndpoint(bob, old);
});

test("composed channel removal serializes with a competing heartbeat and commits revocation once", async () => {
  await fixture.verifyEmails();
  const host = await fixture.forSession("alice");
  const bob = await fixture.forSession("bob");
  const channel = await host.messaging.createConversation({
    kind: "channel",
    name: "Contended meeting",
    private: true,
    emails: ["bob@example.com"],
  });
  const conversationId = channel.result.id;
  await host.meetings.enable(conversationId);
  const publisher = await joinedPublisher(host, bob, conversationId, fixture.orgA);
  const snapshot = await host.meetings.snapshot(conversationId);
  const hostEndpoint = snapshot.call!.participants.find(
    (participant) => participant.actorId === fixture.alice,
  )!;
  const heartbeat = {
    sources: { microphone: false, camera: false, screen: false },
    organizationId: fixture.orgA,
    conversationId,
    callId: publisher.callId,
    participantId: hostEndpoint.id,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: publisher.participantId, kind: "audio" as const }],
  };
  const before = await fixture.db.select().from(realtimeOutbox);
  const removal = await withCompetingMeetingHeartbeat(
    fixture.db,
    { userId: "alice", organizationId: fixture.orgA },
    heartbeat,
    () => host.messaging.removeMember(conversationId, fixture.bob),
  );
  expect(removal).toMatchObject({ result: { removed: true, accessRevoked: true } });
  const [participant] = await fixture.db
    .select()
    .from(messagingParticipants)
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        eq(messagingParticipants.actorEntityId, fixture.bob),
      ),
    );
  expect(participant?.leftAt).toBeInstanceOf(Date);
  const [endpoint] = await fixture.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, publisher.participantId));
  expect(endpoint?.endedAt).toBeInstanceOf(Date);
  const [connection] = await fixture.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, publisher.connectionId));
  expect(connection?.retiredAt).toBeInstanceOf(Date);
  expect(connection?.providerSessionId).toBe("revoked-publisher-session");
  const after = await fixture.db.select().from(realtimeOutbox);
  expect(after).toHaveLength(before.length + 1);
  expect(after.some((row) => row.id === removal.outbox?.id)).toBe(true);
  expect(removal.hints).toContainEqual({
    audience: ["conversation", conversationId],
    domain: "meetings",
    scope: "call",
  });
});
