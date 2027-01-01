import type { MeetingSnapshot, MeetingTrackKind } from "@substrate/contracts/meetings";

import type { MeetingParticipantConnection } from "../room/meeting-stage";
import type {
  CameraQuality,
  MediaSource,
  MeetingActiveConnectionState,
  MeetingMediaDemand,
  MeetingMediaState,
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
  const byId = new Map(call?.participants.map((item) => [item.id, item]));
  const permitted = byId.get(participantId)?.publishKinds ?? [];
  const publications: RemotePublication[] = (call?.tracks ?? [])
    .filter((track) => track.participantId !== participantId)
    .map((track) => {
      const source = kindSources[track.kind];
      return {
        id: track.id,
        participantId: track.participantId,
        media: track.media,
        source,
        enabled: byId.get(track.participantId)?.sources[source] ?? false,
      };
    });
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
  let latest: MeetingMediaDemand;
  let tail = Promise.resolve();
  return (
    receivers: ReceiverDemand[],
    sending: string[],
    sources: MeetingMediaDemand["sources"],
  ): Promise<void> => {
    latest = { receivers: [...receivers], sending: [...sending], sources: { ...sources } };
    const result = tail.then(() => send(() => latest));
    tail = result.catch(() => undefined);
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
  const cameras = visible ? new Set(visibleCameraIds) : undefined;
  let screens: Set<string> | undefined;
  if (visible && options?.visibleScreenParticipantIds) {
    screens = new Set(options.visibleScreenParticipantIds);
  } else if (visible && options?.activeScreenParticipantIds?.length) {
    const active = new Set(options.activeScreenParticipantIds);
    if (participantIds.some((id) => id !== localId && active.has(id))) screens = active;
  }
  const demand: ReceiverDemand[] = [];
  for (const participantId of participantIds) {
    if (participantId === localId) continue;
    demand.push({ participantId, source: "microphone" });
    if (!visible) continue;
    if (cameras?.has(participantId)) {
      const quality = options?.cameraQualities?.[participantId];
      demand.push(
        quality
          ? { participantId, source: "camera", quality }
          : { participantId, source: "camera" },
      );
    }
    if (!screens || screens.has(participantId)) demand.push({ participantId, source: "screen" });
  }
  return demand;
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

/** Returns the connection overlay state for one participant's tile, or undefined when none is needed. */
export function participantConnection(
  participantId: string,
  localParticipantId: string | undefined,
  localConnection: MeetingActiveConnectionState,
  tracks: NonNullable<MeetingSnapshot["call"]>["tracks"],
  remote: Pick<MeetingMediaState["remote"][number], "publication" | "stale">[],
): MeetingParticipantConnection | undefined {
  if (participantId === localParticipantId)
    return localConnection === "connecting" || localConnection === "reconnecting"
      ? localConnection
      : undefined;
  const received = remote.find(
    (entry) =>
      entry.publication.participantId === participantId && entry.publication.source === "camera",
  );
  if (received) return received.stale ? "reconnecting" : undefined;
  return tracks.some((track) => track.participantId === participantId && track.kind === "video")
    ? "connecting"
    : undefined;
}
