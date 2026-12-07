import type {
  MeetingSnapshot,
  MeetingTrackKind,
  meetingHeartbeatInput,
  meetingParticipantInput,
} from "../meetings.ts";
import type {
  CameraQuality,
  MediaSource,
  MeetingMediaDemand,
  ReceiverDemand,
  RemotePublication,
} from "./types.ts";
import type { z } from "zod";

type MeetingParticipantTarget = z.input<typeof meetingParticipantInput>;

export const sourceKinds: Record<MediaSource, MeetingTrackKind> = {
  microphone: "audio",
  camera: "video",
  screen: "screen",
};

const kindSources: Record<MeetingTrackKind, MediaSource> = {
  audio: "microphone",
  video: "camera",
  screen: "screen",
};

/** Server-resolved demand only; membership alone never authorizes a publication. */
export function mediaFromSnapshot(snapshot: MeetingSnapshot, participantId: string) {
  const call = snapshot.availability === "available" ? snapshot.call : null;
  const participant = call?.participants.find((item) => item.id === participantId);
  const permitted = participant?.publishKinds ?? [];
  const publications: RemotePublication[] = (call?.tracks ?? [])
    .filter((track) => track.participantId !== participantId)
    .map((track) => ({
      id: track.id,
      participantId: track.participantId,
      media: track.media,
      source: kindSources[track.kind],
    }));
  return {
    demand: {
      microphone: permitted.includes("audio"),
      camera: permitted.includes("video"),
      screen: permitted.includes("screen"),
    },
    publications,
  };
}

/** The query that scopes every PartyTracks request to one participant of one call. */
export function partytracksParams(participant: MeetingParticipantTarget) {
  const params = new URLSearchParams({
    organizationId: participant.organizationId,
    conversationId: participant.conversationId,
    callId: participant.callId,
    participantId: participant.participantId,
  });
  if (participant.threadId) params.set("threadId", participant.threadId);
  return params.toString();
}

/** The heartbeat body: what this participant receives, whom it asks for, and what it sends. */
export function heartbeatDemand(
  participant: MeetingParticipantTarget,
  { receivers, sending }: MeetingMediaDemand,
): z.input<typeof meetingHeartbeatInput> {
  return {
    ...participant,
    receiveAudio: receivers.some((item) => item.source === "microphone"),
    receiveVideo: receivers.some((item) => item.source === "camera"),
    receiveScreen: receivers.some((item) => item.source === "screen"),
    demands: receivers.map((item) => ({
      participantId: item.participantId,
      kind: sourceKinds[item.source],
    })),
    sending,
  };
}

/** One writer for demand changes, sending reports and periodic lease renewal. */
export function createReceiverDemandWriter(
  send: (readLatest: () => MeetingMediaDemand) => Promise<void>,
) {
  let latest: MeetingMediaDemand = { receivers: [], sending: [] };
  let tail: Promise<void> = Promise.resolve();
  return (demand: ReceiverDemand[], sending: string[]): Promise<void> => {
    latest = { receivers: [...demand], sending: [...sending] };
    const result = tail.then(() => send(() => latest));
    // A failed heartbeat must not poison subsequent demand updates.
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}

export function meetingReceiverDemand(
  participantIds: string[],
  localId: string | undefined,
  visibleCameraIds: string[],
  visible: boolean,
  options?: {
    localSharing?: boolean;
    activeScreenParticipantIds?: string[];
    cameraQualities?: Record<string, CameraQuality>;
  },
): ReceiverDemand[] {
  const activeRemoteScreens = (options?.activeScreenParticipantIds ?? []).filter(
    (id) => id !== localId && participantIds.includes(id),
  );
  return participantIds
    .filter((id) => id !== localId)
    .flatMap((participantId) => {
      const demand: ReceiverDemand[] = [{ participantId, source: "microphone" }];
      if (visible && visibleCameraIds.includes(participantId)) {
        const camera: ReceiverDemand = { participantId, source: "camera" };
        const quality = options?.cameraQualities?.[participantId];
        if (quality) camera.quality = quality;
        demand.push(camera);
      }
      if (
        visible &&
        !options?.localSharing &&
        (activeRemoteScreens.length === 0 || participantId === activeRemoteScreens[0])
      )
        demand.push({ participantId, source: "screen" });
      return demand;
    });
}

export function cameraQuality(
  participantId: string,
  focusedId: string | null,
  screenSharing: boolean,
  tileWidth: number,
): CameraQuality {
  if (screenSharing) return "low";
  if (focusedId) return participantId === focusedId ? "high" : "low";
  return tileWidth < 360 ? "low" : "high";
}
