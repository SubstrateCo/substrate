import type { MeetingSnapshot, MeetingTrackKind } from "@substrate/contracts/meetings";

import type {
  CameraQuality,
  MediaSource,
  MeetingMediaDemand,
  ReceiverDemand,
  RemotePublication,
} from "./types";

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
      enabled:
        call?.participants.find((item) => item.id === track.participantId)?.sources[
          kindSources[track.kind]
        ] ?? false,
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

/** One writer for demand changes, sending reports and periodic lease renewal. */
export function createReceiverDemandWriter(
  send: (readLatest: () => MeetingMediaDemand) => Promise<void>,
) {
  let latest: MeetingMediaDemand = {
    receivers: [],
    sending: [],
    sources: { microphone: false, camera: false, screen: false },
  };
  let tail: Promise<void> = Promise.resolve();
  return (
    demand: ReceiverDemand[],
    sending: string[],
    sources: MeetingMediaDemand["sources"],
  ): Promise<void> => {
    latest = { receivers: [...demand], sending: [...sending], sources: { ...sources } };
    const result = tail.then(() => send(() => latest));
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
    visibleScreenParticipantIds?: string[];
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
        (options?.visibleScreenParticipantIds
          ? options.visibleScreenParticipantIds.includes(participantId)
          : activeRemoteScreens.length === 0 || activeRemoteScreens.includes(participantId))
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
