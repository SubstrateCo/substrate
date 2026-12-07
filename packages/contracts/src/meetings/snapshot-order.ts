import type { MeetingSnapshot } from "./meetings.ts";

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

/**
 * How often a meeting snapshot is read again. An admitted participant keeps safety polling for
 * stalled signaling. Otherwise meeting hints refresh the snapshot while realtime is `live`, so it
 * polls only as a fallback.
 */
export function meetingPollInterval(
  snapshot: MeetingSnapshot | undefined,
  participantId?: string,
  live = false,
) {
  const active =
    participantId &&
    snapshot?.call?.participants.some((participant) => participant.id === participantId);
  if (active) return 15_000;
  return live ? false : 30_000;
}

/** The workspace knows the conversation has no call, so only a hint can change that. */
export function knownWithoutCall(snapshot: MeetingSnapshot | undefined) {
  return snapshot?.availability === "available" && !snapshot.call;
}
