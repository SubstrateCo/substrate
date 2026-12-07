import type { MeetingSnapshot, meetingParticipantInput } from "@substrate/contracts/meetings";
import {
  createReceiverDemandWriter,
  heartbeatDemand,
  partytracksParams,
} from "@substrate/contracts/meetings/media/demand";
import type { MeetingMediaSignaling } from "@substrate/contracts/meetings/media/types";

import { api } from "@/api/client";
import { getMeetingIceServers, heartbeatMeeting } from "@/api/meetings/requests";
import { PartyTracks, setLogLevel } from "partytracks/client";
import type { z } from "zod";

type Participant = z.input<typeof meetingParticipantInput>;
setLogLevel("none");

export function createMeetingMediaSignaling(
  participant: Participant,
  onSnapshot: (snapshot: MeetingSnapshot) => void,
): MeetingMediaSignaling {
  return {
    createTracks: (iceServers, headers) => {
      headers.set("Content-Type", "application/json");
      // The server lists a pushed track to others only after the heartbeat reports it sending.
      headers.set("x-substrate-media-announce", "sending");
      const tracks = new PartyTracks({
        prefix: "/api/v1/meetings/partytracks",
        apiExtraParams: partytracksParams(participant),
        iceServers,
        headers,
        maxApiHistory: 1,
      });
      // SDK history contains raw SDP. Do not retain or export it with diagnostics.
      tracks.history.addEventListener("logentry", () => {
        tracks.history.entries.length = 0;
      });
      return tracks;
    },
    getIceServers: async () =>
      (await getMeetingIceServers({ data: participant, signal: AbortSignal.timeout(15_000) }))
        .iceServers,
    discardSession: async (connectionId) => {
      const result = await api.meetings.partytracks.sessions[":sessionId"].$delete(
        { param: { sessionId: connectionId }, query: participant },
        { init: { signal: AbortSignal.timeout(15_000) } },
      );
      if (!result.ok) throw new Error("Could not discard the media session.");
    },
    setReceiverDemand: createReceiverDemandWriter(async (readLatest) => {
      const snapshot = await heartbeatMeeting({
        data: heartbeatDemand(participant, readLatest()),
        signal: AbortSignal.timeout(15_000),
      });
      onSnapshot(snapshot);
    }),
  };
}
