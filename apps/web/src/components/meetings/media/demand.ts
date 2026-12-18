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
  let latest: MeetingMediaDemand = {
    receivers: [],
    sending: [],
    sources: { microphone: false, camera: false, screen: false },
  };
  let tail = Promise.resolve();
  return (
    receivers: ReceiverDemand[],
    sending: string[],
    sources: MeetingMediaDemand["sources"],
  ): Promise<void> => {
    latest = { receivers: [...receivers], sending: [...sending], sources: { ...sources } };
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
  const activeScreens = (options?.activeScreenParticipantIds ?? []).filter(
    (id) => id !== localId && participantIds.includes(id),
  );
  const visibleScreens = options?.visibleScreenParticipantIds;
  return participantIds
    .filter((id) => id !== localId)
    .flatMap((participantId) => {
      const demand: ReceiverDemand[] = [{ participantId, source: "microphone" }];
      if (visible && visibleCameraIds.includes(participantId)) {
        const quality = options?.cameraQualities?.[participantId];
        demand.push(
          quality
            ? { participantId, source: "camera", quality }
            : { participantId, source: "camera" },
        );
      }
      const wantScreen = visibleScreens
        ? visibleScreens.includes(participantId)
        : !activeScreens.length || activeScreens.includes(participantId);
      if (visible && wantScreen) demand.push({ participantId, source: "screen" });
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
