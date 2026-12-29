import type { MeetingJoinResult, MeetingSnapshot } from "@substrate/contracts/meetings";

import { useQuery } from "@tanstack/react-query";

import { useCallback, useEffect, useRef, useState } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { useIdleCallGuard } from "@/components/meetings/idle/idle-call";
import type { MeetingMediaController } from "@/components/meetings/media/controller";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { meetingPresence } from "@/queries/meetings/snapshot-order";

/** Sends one heartbeat at a time and ignores completions after the session stops. */
export function startHeartbeat(
  controller: Pick<MeetingMediaController, "heartbeat">,
  handlers: { onSuccess: () => void; onFailure: (cause: Error, failures: number) => void },
) {
  let stopped = false;
  let busy = false;
  let failures = 0;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await controller.heartbeat();
      failures = 0;
      if (!stopped) handlers.onSuccess();
    } catch (failure) {
      if (!stopped)
        handlers.onFailure(
          failure instanceof Error ? failure : new Error("The meeting connection was interrupted."),
          ++failures,
        );
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void run(), 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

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
  const [present, setPresent] = useState<MeetingSnapshot>();
  if (presence === "present" && present !== snapshot.data) setPresent(snapshot.data);
  const view =
    presence === "unproven" && !confirmedAbsent ? (present ?? joined?.snapshot) : snapshot.data;
  const call = view?.call;
  const missing = presence === "absent" || (presence === "unproven" && confirmedAbsent);
  const accessLost = !!joined && isAccessFailure(snapshot.error);
  const ended = endReason !== null || missing || accessLost;
  if (!endReason && (missing || accessLost)) setEndReason(accessLost ? "removed" : "ended");
  const endsAt = call?.endsAt ?? joined?.snapshot.call?.endsAt;

  const left = useRef(false);
  const leaveCall = useCallback(() => {
    if (left.current) return;
    left.current = true;
    void controller.leave();
    if (participantId && callId) onLeave({ participantId, callId });
  }, [callId, controller, onLeave, participantId]);

  useEffect(() => {
    if (ended) {
      onEnded();
      void controller.leave();
      if (callId) sounds.playEvent(`${callId}:ended`, "call-ended");
    }
  }, [callId, controller, ended, onEnded, sounds]);

  useEffect(() => {
    const active = Boolean(participantId && callId && !ended);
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
      leaveCall();
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [callId, ended, endsAt, leaveCall, participantId]);

  const unproven = presence === "unproven" && !confirmedAbsent && !ended;
  const refetchSnapshot = snapshot.refetch;
  useEffect(() => {
    if (!unproven || !callId || !participantId) return;
    let active = true;
    const startedAt = Math.max(snapshot.dataUpdatedAt, Date.now());
    void refetchSnapshot().then((result) => {
      if (!active || !result.isSuccess || result.dataUpdatedAt < startedAt) return;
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
    leaveCall();
  });

  const previousParticipants = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!participantId || !call || ended) return;
    const current = new Set(call.participants.map((p) => p.id));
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

  const [heartbeatFailing, setHeartbeatFailing] = useState(false);
  useEffect(() => {
    if (!participantId || !callId || ended) return;
    return startHeartbeat(controller, {
      onSuccess: () => setHeartbeatFailing(false),
      onFailure: (cause, failures) => {
        if (isAccessFailure(cause)) {
          setEndReason("removed");
          void controller.leave();
        } else if (failures >= 2) setHeartbeatFailing(true);
      },
    });
  }, [callId, controller, ended, participantId]);

  useEffect(() => {
    if (ended) return;
    window.addEventListener("pagehide", leaveCall);
    return () => window.removeEventListener("pagehide", leaveCall);
  }, [ended, leaveCall]);

  const removedByServer =
    endReason !== "timed-out" && missing && snapshot.data?.call?.id === callId;
  return {
    snapshot,
    call,
    participantId,
    callId,
    presence,
    endReason,
    setEndReason,
    ended,
    removed: endReason === "removed" || accessLost || removedByServer,
    endsAt,
    controlWarning:
      joined && !ended && (heartbeatFailing || snapshot.error)
        ? "Can’t reach the meeting server. Retrying…"
        : null,
    idleGuard,
    leave: () => {
      leaveCall();
      onClose();
    },
  };
}
