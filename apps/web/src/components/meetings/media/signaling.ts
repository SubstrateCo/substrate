import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import type { MeetingSnapshot, meetingParticipantInput } from "@substrate/contracts/meetings";

import { createReceiverDemandWriter, sourceKinds } from "./demand";
import type { MeetingMediaSignaling } from "./types";
import { api } from "@/api/client";
import { getMeetingIceServers, heartbeatMeeting } from "@/api/meetings/requests";
import { PartyTracks, setLogLevel } from "partytracks/client";
import type { z } from "zod";

type Participant = z.input<typeof meetingParticipantInput>;
const timeout = () => AbortSignal.timeout(15_000);
setLogLevel("none");

export function createMeetingMediaSignaling(
  participant: Participant,
  onSnapshot: (snapshot: MeetingSnapshot) => void,
): MeetingMediaSignaling {
  return {
    createTracks(iceServers, headers) {
      headers.set("Content-Type", "application/json");
      headers.set(apiProtocolHeader, String(apiProtocol));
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
      (await getMeetingIceServers({ data: participant, signal: timeout() })).iceServers,
    discardSession: async (sessionId) => {
      const res = await api.meetings.partytracks.sessions[":sessionId"].$delete(
        { param: { sessionId }, query: participant },
        { init: { signal: timeout() } },
      );
      if (!res.ok) throw new Error("Could not discard the media session.");
    },
    setReceiverDemand: createReceiverDemandWriter(async (readLatest) => {
      const { receivers: demand, sending, sources } = readLatest();
      onSnapshot(
        await heartbeatMeeting({
          data: {
            ...participant,
            receiveAudio: demand.some((i) => i.source === "microphone"),
            receiveVideo: demand.some((i) => i.source === "camera"),
            receiveScreen: demand.some((i) => i.source === "screen"),
            demands: demand.map((i) => ({
              participantId: i.participantId,
              kind: sourceKinds[i.source],
            })),
            sending,
            sources,
          },
          signal: timeout(),
        }),
      );
    }),
  };
}
