import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import type { MeetingMediaState } from "../media/types";
import type { MeetingParticipantConnection } from "../room/meeting-stage";

/**
 * Returns the connection state to show on one participant's tile, or undefined when the tile
 * needs none. Your own tile shows your meeting connection. Another person's tile shows
 * "connecting" while their published camera has not arrived here yet.
 */
export function participantConnection(
  participantId: string,
  localParticipantId: string | undefined,
  localConnection: "connecting" | "connected" | "reconnecting" | "error",
  tracks: NonNullable<MeetingSnapshot["call"]>["tracks"],
  remote: Pick<MeetingMediaState["remote"][number], "publication">[],
): MeetingParticipantConnection | undefined {
  if (participantId === localParticipantId)
    return localConnection === "connecting" || localConnection === "reconnecting"
      ? localConnection
      : undefined;
  const publishesCamera = tracks.some(
    (track) => track.participantId === participantId && track.kind === "video",
  );
  if (!publishesCamera) return undefined;
  const received = remote.some(
    (entry) =>
      entry.publication.participantId === participantId && entry.publication.source === "camera",
  );
  return received ? undefined : "connecting";
}
