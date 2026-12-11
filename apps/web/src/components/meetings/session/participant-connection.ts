import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import type { MeetingActiveConnectionState, MeetingMediaState } from "../media/types";
import type { MeetingParticipantConnection } from "../room/meeting-stage";

/**
 * Returns the connection state to show on one participant's tile, or undefined when the tile
 * needs none. Your own tile shows only your media transport. Another person's tile shows
 * "connecting" while their published camera has not arrived here yet, and "reconnecting" while
 * it shows their last frame until a replacement arrives.
 */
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
  const publishesCamera = tracks.some(
    (track) => track.participantId === participantId && track.kind === "video",
  );
  return publishesCamera ? "connecting" : undefined;
}
