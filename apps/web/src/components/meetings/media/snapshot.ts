import type { MeetingSnapshot, MeetingTrackKind } from "@substrate/contracts/meetings";

import type { MediaSource, RemotePublication } from "./types";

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
