import { readResult } from "@substrate/contracts/http-result";
import { ringsOnClientClock } from "@substrate/contracts/meetings/ring-clock";

import { api } from "@/api/client";

const meetings = api.meetings;
const rings = meetings.rings;
type Body<T extends (...args: never[]) => object> = Parameters<T>[0] extends { json: infer B }
  ? B
  : never;
type Query<T extends (...args: never[]) => object> = Parameters<T>[0] extends { query: infer Q }
  ? Q
  : never;
const init = (signal?: AbortSignal) => ({ init: { signal } });

export type MeetingTarget = Query<typeof meetings.snapshot.$get>;
export type MeetingParticipantTarget = Body<typeof meetings.ice.$post>;

export const getMeeting = (query: MeetingTarget, signal?: AbortSignal) =>
  readResult(meetings.snapshot.$get({ query }, init(signal)));
export const joinMeeting = (json: Body<typeof meetings.join.$post>) =>
  readResult(meetings.join.$post({ json }));
export const getMeetingIceServers = (json: MeetingParticipantTarget, signal?: AbortSignal) =>
  readResult(meetings.ice.$post({ json }, init(signal)));
export const heartbeatMeeting = (
  json: Body<typeof meetings.heartbeat.$post>,
  signal?: AbortSignal,
) => readResult(meetings.heartbeat.$post({ json }, init(signal)));
export const leaveMeeting = (json: MeetingParticipantTarget) =>
  readResult(meetings.leave.$post({ json }));
export const endMeeting = (json: Body<typeof meetings.end.$post>) =>
  readResult(meetings.end.$post({ json }));
export const removeMeetingParticipant = (json: Body<typeof meetings.remove.$post>) =>
  readResult(meetings.remove.$post({ json }));
/** PartyTracks routes answer in the SDK's own shape, not the result envelope. */
export async function discardMeetingSession(
  sessionId: string,
  query: MeetingParticipantTarget,
  signal?: AbortSignal,
) {
  const response = await meetings.partytracks.sessions[":sessionId"].$delete(
    { param: { sessionId }, query },
    init(signal),
  );
  if (!response.ok) throw new Error("Could not discard the media session.");
}

/** Ring lists carry the server's clock; each ring's expiry moves to the device clock. */
export const meetingRingInbox = async (organizationId: string, signal?: AbortSignal) =>
  ringsOnClientClock(
    await readResult(rings.inbox.$get({ query: { organizationId } }, init(signal))),
  );
export const listMeetingRings = async (
  query: Query<typeof rings.list.$get>,
  signal?: AbortSignal,
) => ringsOnClientClock(await readResult(rings.list.$get({ query }, init(signal))));
export const createMeetingRing = (json: Body<typeof rings.create.$post>) =>
  readResult(rings.create.$post({ json }));
export const cancelMeetingRing = (json: Body<typeof rings.cancel.$post>) =>
  readResult(rings.cancel.$post({ json }));
export const respondMeetingRing = (json: Body<typeof rings.respond.$post>) =>
  readResult(rings.respond.$post({ json }));
