import type { MeetingJoinResult, MeetingSnapshot } from "@substrate/contracts/meetings";

import { useQuery } from "@tanstack/react-query";

import { useCallback, useEffect, useRef, useState } from "react";

import { startHeartbeat } from "./heartbeat";
import { isAccessFailure } from "@/api/access-failure";
import { useIdleCallGuard } from "@/components/meetings/idle/idle-call";
import type { MeetingMediaController } from "@/components/meetings/media/controller";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { meetingPresence } from "@/queries/meetings/snapshot-order";

/** Owns membership, expiry and departure for one meeting-window session. */
export function useMeetingLifecycle({
  organizationId,
  conversationId,
  threadId,
  live,
  controller,
  joined,
  onLeave,
  sounds,
  onClose,
  onEnded,
}: {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  live: boolean;
  controller: Pick<MeetingMediaController, "leave" | "heartbeat" | "sampleAudioEnergy">;
  joined?: MeetingJoinResult;
  onLeave: (target: { participantId: string; callId: string }) => void;
  sounds: Pick<MeetingSoundController, "playEvent">;
  onClose: () => void;
  onEnded: () => void;
}) {
  const [endReason, setEndReason] = useState<null | "ended" | "idle" | "removed" | "timed-out">(
    null,
  );
  const participantId = joined?.participantId;
  const callId = joined?.snapshot.call?.id;
  const joinRevision = joined?.snapshot.call?.revision;
  const snapshot = useQuery({
    ...meetingQueryOptions(organizationId, conversationId, participantId, threadId, live),
    enabled: !endReason,
    subscribed: !endReason,
  });
  const presence =
    participantId && callId && snapshot.data
      ? meetingPresence(snapshot.data, { callId, participantId, revision: joinRevision })
      : undefined;
  const [confirmedAbsent, setConfirmedAbsent] = useState(false);
  // Keep the last proven membership on screen while a fresh read confirms absence.
  const [present, setPresent] = useState<MeetingSnapshot>();
  if (presence === "present" && present !== snapshot.data) setPresent(snapshot.data);
  const view =
    presence === "unproven" && !confirmedAbsent ? (present ?? snapshot.data) : snapshot.data;
  const call = view?.call;
  const missing = presence === "absent" || (presence === "unproven" && confirmedAbsent);
  const accessLost = !!joined && isAccessFailure(snapshot.error);
  const ended = endReason !== null || missing || accessLost;
  useEffect(() => {
    if (ended) onEnded();
  }, [ended, onEnded]);
  if (!endReason && (missing || accessLost)) setEndReason(accessLost ? "removed" : "ended");
  const endsAt = call?.endsAt ?? joined?.snapshot.call?.endsAt;
  const leaveMutate = onLeave;
  useEffect(() => {
    const active = participantId && callId && !ended;
    if (!endsAt || !active) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const remaining = Date.parse(endsAt) - Date.now();
      if (remaining > 0) {
        timer = setTimeout(check, remaining);
        return;
      }
      setEndReason("timed-out");
      void controller.leave();
      leaveMutate({ participantId, callId });
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [callId, controller, ended, endsAt, leaveMutate, participantId]);
  const unproven = presence === "unproven" && !confirmedAbsent && !ended;
  const refetchSnapshot = snapshot.refetch;
  useEffect(() => {
    if (!unproven || !callId || !participantId) return;
    let active = true;
    const startedAt = Math.max(snapshot.dataUpdatedAt, Date.now());
    void refetchSnapshot().then((result) => {
      // A cancelled or failed read proves nothing; the next update tries again.
      if (!active || !result.data || result.dataUpdatedAt < startedAt) return;
      if (
        meetingPresence(result.data, { callId, participantId, revision: joinRevision }) !==
        "present"
      )
        setConfirmedAbsent(true);
    });
    return () => {
      active = false;
    };
  }, [callId, joinRevision, participantId, refetchSnapshot, snapshot.dataUpdatedAt, unproven]);
  const idleGuard = useIdleCallGuard(controller, !!joined && !ended, () => {
    setEndReason("idle");
    void controller.leave();
    if (participantId && callId) leaveMutate({ participantId, callId });
  });
  const removed =
    endReason === "removed" ||
    accessLost ||
    (endReason !== "timed-out" && missing && snapshot.data?.call?.id === callId);
  const previousParticipants = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!participantId || !call || ended) return;
    const current = new Set<string>(call.participants.map((participant) => participant.id));
    const previous = previousParticipants.current;
    previousParticipants.current = current;
    if (!previous) return;
    for (const id of current)
      if (id !== participantId && !previous.has(id))
        sounds.playEvent(`${call.id}:joined:${id}`, "participant-joined");
    for (const id of previous)
      if (id !== participantId && !current.has(id))
        sounds.playEvent(`${call.id}:left:${id}`, "participant-left");
  }, [call, ended, participantId, sounds]);
  useEffect(() => {
    if (ended && callId) sounds.playEvent(`${callId}:ended`, "call-ended");
  }, [callId, ended, sounds]);
  const [heartbeatFailing, setHeartbeatFailing] = useState(false);
  useEffect(() => {
    if (!participantId || !callId || ended) return;
    return startHeartbeat(controller, {
      onSuccess: () => setHeartbeatFailing(false),
      onFailure: (cause, failures) => {
        if (isAccessFailure(cause)) {
          setEndReason("removed");
          void controller.leave();
          return;
        }
        if (failures >= 2) setHeartbeatFailing(true);
      },
    });
  }, [callId, controller, ended, participantId]);
  // A snapshot error already includes its retry. Lost access ends the meeting instead.
  const controlWarning =
    joined && !ended && (heartbeatFailing || snapshot.error)
      ? "Can’t reach the meeting server. Retrying…"
      : null;
  useEffect(() => {
    if (ended) void controller.leave();
  }, [controller, ended]);
  const left = useRef(false);
  const leaveCall = useCallback(() => {
    if (left.current) return;
    left.current = true;
    void controller.leave();
    if (participantId && callId) leaveMutate({ participantId, callId });
  }, [callId, controller, leaveMutate, participantId]);
  useEffect(() => {
    if (ended) return;
    window.addEventListener("pagehide", leaveCall);
    return () => window.removeEventListener("pagehide", leaveCall);
  }, [ended, leaveCall]);
  return {
    snapshot,
    call,
    participantId,
    callId,
    presence,
    endReason,
    setEndReason,
    ended,
    removed,
    endsAt,
    controlWarning,
    idleGuard,
    leave: () => {
      leaveCall();
      onClose();
    },
  };
}
