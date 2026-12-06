import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { replaceEqualDeep, type QueryClient, type QueryKey } from "@tanstack/react-query";

/**
 * Whether `incoming` may replace `current`. Only two snapshots of the same call that both carry a
 * revision can be ordered; anything else is accepted, as before revisions existed.
 */
export function supersedesMeetingSnapshot(
  current: MeetingSnapshot | undefined,
  incoming: MeetingSnapshot,
) {
  const before = current?.call;
  const after = incoming.call;
  if (!before || !after || before.id !== after.id) return true;
  if (before.revision === undefined || after.revision === undefined) return true;
  return after.revision >= before.revision;
}

/** Structural sharing for the meeting query that also keeps an older snapshot out. */
export function shareMeetingSnapshot(
  current: MeetingSnapshot | undefined,
  incoming: MeetingSnapshot,
) {
  return supersedesMeetingSnapshot(current, incoming)
    ? replaceEqualDeep(current, incoming)
    : current;
}

/** Writes a snapshot unless the cache already holds a newer one of the same call. */
export function writeMeetingSnapshot(
  client: QueryClient,
  queryKey: QueryKey,
  snapshot: MeetingSnapshot,
) {
  client.setQueryData<MeetingSnapshot>(queryKey, (current) =>
    supersedesMeetingSnapshot(current, snapshot) ? snapshot : undefined,
  );
}

/**
 * Where a joined participant stands in a snapshot. Absence is proven only by a later revision of
 * the joined call. Any other absence ("unproven") may be a read that started before the join, so
 * it needs a fresh read before the session ends.
 */
export function meetingPresence(
  snapshot: MeetingSnapshot,
  joined: { callId: string; participantId: string; revision?: number },
): "present" | "absent" | "unproven" {
  const call = snapshot.call;
  if (call?.id !== joined.callId) return "unproven";
  if (call.participants.some((participant) => participant.id === joined.participantId))
    return "present";
  return call.revision !== undefined &&
    joined.revision !== undefined &&
    call.revision >= joined.revision
    ? "absent"
    : "unproven";
}
