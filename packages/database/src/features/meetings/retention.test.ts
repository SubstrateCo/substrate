import { setupDatabase } from "../../testing/database/database";
import { messageMeetings } from "./messages";
import { createMeetingRepository } from "./repository";
import { deleteEndedCallState } from "./retention";
import { meetingRings } from "./rings/rings.schema";
import {
  meetingCalls,
  meetingConnections,
  meetingDemands,
  meetingEndpoints,
  meetingTracks,
} from "./schema";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000);

/** A call with an endpoint, a connection, a track, a demand and a ring, ended `hours` ago. */
async function endedCall(name: string, hours: number, providerSessionId: string | null = null) {
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name });
  const meetings = createMeetingRepository(f.db, { userId: "alice", organizationId: f.orgA });
  await meetings.enable(channel.id);
  const joined = await meetings.join(channel.id);
  const callId = joined.snapshot.call!.id;
  const endpointId = joined.participantId;
  const [connection] = await f.db
    .insert(meetingConnections)
    .values({
      organizationId: f.orgA,
      endpointId,
      direction: "send",
      providerSessionId,
      retiredAt: new Date(),
    })
    .returning();
  await f.db.insert(meetingTracks).values({
    organizationId: f.orgA,
    endpointId,
    connectionId: connection!.id,
    kind: "audio",
    state: "closed",
  });
  await f.db.insert(meetingDemands).values({
    organizationId: f.orgA,
    receiverEndpointId: endpointId,
    sourceEndpointId: endpointId,
    kind: "audio",
  });
  await f.db.insert(meetingRings).values({
    organizationId: f.orgA,
    callId,
    callerEndpointId: endpointId,
    callerOrganizationId: f.orgA,
    callerActorEntityId: f.alice,
    targetOrganizationId: f.orgA,
    targetActorEntityId: f.bob,
    state: "declined",
    expiresAt: hoursAgo(hours),
    resolvedAt: hoursAgo(hours),
  });
  await f.db
    .update(meetingEndpoints)
    .set({ endedAt: hoursAgo(hours) })
    .where(eq(meetingEndpoints.callId, callId));
  const [call] = await f.db
    .update(meetingCalls)
    .set({ endedAt: hoursAgo(hours) })
    .where(eq(meetingCalls.id, callId))
    .returning();
  return { call: call!, connectionId: connection!.id };
}

async function remaining(callId: string) {
  const endpoints = await f.db
    .select({ id: meetingEndpoints.id })
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.callId, callId));
  const ids = endpoints.map(({ id }) => id);
  const rows = async (count: () => Promise<unknown[]>) => (ids.length ? (await count()).length : 0);
  return {
    endpoints: ids.length,
    connections: await rows(() =>
      f.db.select().from(meetingConnections).where(inArray(meetingConnections.endpointId, ids)),
    ),
    tracks: await rows(() =>
      f.db.select().from(meetingTracks).where(inArray(meetingTracks.endpointId, ids)),
    ),
    demands: await rows(() =>
      f.db.select().from(meetingDemands).where(inArray(meetingDemands.receiverEndpointId, ids)),
    ),
    rings: (await f.db.select().from(meetingRings).where(eq(meetingRings.callId, callId))).length,
  };
}

const none = { endpoints: 0, connections: 0, tracks: 0, demands: 0, rings: 0 };
const one = { endpoints: 1, connections: 1, tracks: 1, demands: 1, rings: 1 };

test("media state of calls ended over a day ago is deleted once its cleanup finished", async () => {
  await f.verifyEmails();
  const old = await endedCall("old", 30);
  const recent = await endedCall("recent", 2);
  const releasing = await endedCall("releasing", 30, "session");
  const dayAgo = hoursAgo(24);

  expect(await deleteEndedCallState(f.db, dayAgo, 10)).toBe(1);
  expect(await remaining(old.call.id)).toEqual(none);
  expect(await remaining(recent.call.id)).toEqual(one);
  expect(await remaining(releasing.call.id)).toEqual(one);

  // The call stays, and its timeline message still shows the ended call.
  const shown = await messageMeetings(f.db, [old.call.messageId!]);
  expect(shown.get(old.call.messageId!)?.meeting).toMatchObject({
    id: old.call.id,
    endedAt: old.call.endedAt!.toISOString(),
    participantCount: 0,
  });

  await f.db
    .update(meetingConnections)
    .set({ providerSessionId: null })
    .where(eq(meetingConnections.id, releasing.connectionId));
  expect(await deleteEndedCallState(f.db, dayAgo, 10)).toBe(1);
  expect(await remaining(releasing.call.id)).toEqual(none);
  expect(await deleteEndedCallState(f.db, dayAgo, 10)).toBe(0);
});
