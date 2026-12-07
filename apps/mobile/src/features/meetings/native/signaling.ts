import type { MeetingSnapshot } from "@substrate/contracts/meetings";
import {
  createReceiverDemandWriter,
  heartbeatDemand,
  partytracksParams,
} from "@substrate/contracts/meetings/media/demand";
import type { MeetingMediaSignaling } from "@substrate/contracts/meetings/media/types";

import {
  discardMeetingSession,
  getMeetingIceServers,
  heartbeatMeeting,
  type MeetingParticipantTarget,
} from "../api";
import { authClient } from "@/api/auth-client";
import { apiURL, mobileOrigin } from "@/api/config";

/** Hermes has no `AbortSignal.timeout`. */
export function timeoutSignal(ms: number) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("The meeting server did not answer in time.")), ms);
  return controller.signal;
}

/**
 * The meeting's control plane on a phone. PartyTracks sends its own requests with the global
 * `fetch`, so they carry the session cookie and the app origin as headers, like the app's API
 * client does. The cookie is read again before every heartbeat, so a renewed session reaches the
 * next media request too.
 */
export function createNativeMeetingSignaling(
  participant: MeetingParticipantTarget,
  onSnapshot: (snapshot: MeetingSnapshot) => void,
): MeetingMediaSignaling {
  // The controller's first step is a heartbeat, which reads the cookie before any media request.
  let cookie = "";
  const connections = new Set<Headers>();
  const authorize = (headers: Headers) => {
    if (cookie) headers.set("Cookie", cookie);
    headers.set("Origin", mobileOrigin);
  };
  return {
    createTracks: (iceServers, headers) => {
      headers.set("Content-Type", "application/json");
      // The server lists a pushed track to others only after the heartbeat reports it sending.
      headers.set("x-substrate-media-announce", "sending");
      authorize(headers);
      connections.add(headers);
      // oxlint-disable-next-line typescript/no-require-imports -- PartyTracks must load after the WebRTC globals exist.
      const { createPartyTracks }: typeof import("./party-tracks") = require("./party-tracks");
      const tracks = createPartyTracks({
        prefix: `${apiURL}/api/mobile/meetings/partytracks`,
        apiExtraParams: partytracksParams(participant),
        iceServers,
        headers,
        maxApiHistory: 1,
      });
      // SDK history contains raw SDP. Do not retain it.
      tracks.history.addEventListener("logentry", () => {
        tracks.history.entries.length = 0;
      });
      return tracks;
    },
    getIceServers: async () =>
      (await getMeetingIceServers(participant, timeoutSignal(15_000))).iceServers,
    discardSession: (sessionId) =>
      discardMeetingSession(sessionId, participant, timeoutSignal(15_000)),
    setReceiverDemand: createReceiverDemandWriter(async (readLatest) => {
      cookie = await authClient.getCookie();
      for (const headers of connections) authorize(headers);
      onSnapshot(
        await heartbeatMeeting(heartbeatDemand(participant, readLatest()), timeoutSignal(15_000)),
      );
    }),
  };
}
