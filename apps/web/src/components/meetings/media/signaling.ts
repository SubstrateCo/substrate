import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import type { MeetingSnapshot, meetingParticipantInput } from "@substrate/contracts/meetings";

import { createReceiverDemandWriter, sourceKinds } from "./demand";
import type { MeetingMediaSignaling } from "./types";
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
      headers.set(apiProtocolHeader, String(apiProtocol));
      // The server lists a pushed track to others only after the heartbeat reports it sending.
      headers.set("x-substrate-media-announce", "sending");
      const params = new URLSearchParams({
        organizationId: participant.organizationId,
        conversationId: participant.conversationId,
        callId: participant.callId,
        participantId: participant.participantId,
      });
      if (participant.threadId) params.set("threadId", participant.threadId);
      const tracks = new PartyTracks({
        prefix: "/api/v1/meetings/partytracks",
        apiExtraParams: params.toString(),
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
      const { receivers: demand, sending, sources } = readLatest();
      const snapshot = await heartbeatMeeting({
        data: {
          ...participant,
          receiveAudio: demand.some((item) => item.source === "microphone"),
          receiveVideo: demand.some((item) => item.source === "camera"),
          receiveScreen: demand.some((item) => item.source === "screen"),
          demands: demand.map((item) => ({
            participantId: item.participantId,
            kind: sourceKinds[item.source],
          })),
          sending,
          sources,
        },
        signal: AbortSignal.timeout(15_000),
      });
      onSnapshot(snapshot);
    }),
  };
}
