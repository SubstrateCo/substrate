import type { meetingCleanupWork } from "@substrate/database/trusted";

import type { MeetingSfu } from "./sfu";
import { SfuError } from "./sfu";

type CleanupTrack = Pick<
  Awaited<ReturnType<typeof meetingCleanupWork>>[number]["tracks"][number],
  "id" | "mid" | "sourceTrackId" | "state"
>;

export async function cleanupSfuConnection(
  sfu: MeetingSfu,
  sessionId: string,
  tracks: readonly CleanupTrack[],
  revoked: boolean,
  uncertain: boolean,
) {
  try {
    const session = await sfu.inspect(sessionId);
    const resources = session.tracks ?? [];
    const resourceFor = (track: CleanupTrack) =>
      resources.find(
        (r) => r.mid === track.mid || r.trackName === (track.sourceTrackId ?? track.id),
      );
    const targets = revoked
      ? resources.flatMap((t) => (t.status !== "inactive" && t.mid ? [t.mid] : []))
      : tracks
          .filter((t) => t.state === "closing")
          .flatMap((track) => {
            const resource = resourceFor(track);
            return resource?.mid && resource.status !== "inactive" ? [resource.mid] : [];
          });
    const closed = await sfu.close(sessionId, [...new Set(targets)]);
    const closedTrackIds = tracks.flatMap((track) => {
      if (track.state !== "closing") return [];
      const resource = resourceFor(track);
      const confirmed =
        resource?.status === "inactive" ||
        (resource?.mid && closed.includes(resource.mid)) ||
        (!resource && !uncertain);
      return confirmed ? [track.id] : [];
    });
    // Never forget a retired session while a timed-out allocation can still appear in it.
    // With no uncertain operation, every successful close fences the last known mutation.
    const sessionGone =
      revoked &&
      !uncertain &&
      resources.every((r) => r.status === "inactive" || (r.mid && closed.includes(r.mid)));
    return { closedTrackIds, sessionGone };
  } catch (error) {
    if (error instanceof SfuError && error.sessionGone)
      return {
        closedTrackIds: tracks.flatMap((t) => (t.state === "closing" ? [t.id] : [])),
        sessionGone: true,
      };
    throw error;
  }
}
