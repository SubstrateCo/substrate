import type { MeetingJoinResult, MeetingSnapshot } from "@substrate/contracts/meetings";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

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

type LifecycleOptions = {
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
};

type EndReason = "ended" | "idle" | "removed" | "timed-out";

function membershipOutcome(
  endReason: EndReason | null,
  accessLost: boolean,
  missing: boolean,
  sameCall: boolean,
) {
  const ended = endReason !== null || missing || accessLost;
  const removedByServer = endReason !== "timed-out" && missing && sameCall;
  return { ended, removed: endReason === "removed" || accessLost || removedByServer };
}

function useMeetingMembership({
  organizationId,
  conversationId,
  threadId,
  live,
  joined,
}: LifecycleOptions) {
  const [endReason, setEndReason] = useState<EndReason | null>(null);
  const participantId = joined?.participantId;
  const snapshot = useQuery({
    ...meetingQueryOptions(organizationId, conversationId, participantId, threadId, live),
    enabled: !endReason,
    subscribed: !endReason,
  });
  const accessLost = !!joined && isAccessFailure(snapshot.error);
  const { presence, call, missing, callId } = useConfirmedPresence(
    snapshot,
    joined,
    !!endReason || accessLost,
  );
  const outcome = membershipOutcome(
    endReason,
    accessLost,
    missing,
    snapshot.data?.call?.id === callId,
  );
  if (!endReason && outcome.ended) setEndReason(accessLost ? "removed" : "ended");
  return {
    snapshot,
    call,
    participantId,
    callId,
    presence,
    endReason,
    setEndReason,
    ...outcome,
    endsAt: call?.endsAt ?? joined?.snapshot.call?.endsAt,
  };
}

function joinedPresence(
  snapshot: MeetingSnapshot | undefined,
  callId?: string,
  participantId?: string,
  revision?: number,
) {
  if (!snapshot || !callId || !participantId) return;
  return meetingPresence(snapshot, { callId, participantId, revision });
}

function useConfirmedPresence(
  snapshot: UseQueryResult<MeetingSnapshot>,
  joined: MeetingJoinResult | undefined,
  stopped: boolean,
) {
  const callId = joined?.snapshot.call?.id;
  const participantId = joined?.participantId;
  const revision = joined?.snapshot.call?.revision;
  const presence = joinedPresence(snapshot.data, callId, participantId, revision);
  const [confirmedAbsent, setConfirmedAbsent] = useState(false);
  const [present, setPresent] = useState<MeetingSnapshot>();
  if (presence === "present" && present !== snapshot.data) setPresent(snapshot.data);
  const unproven = presence === "unproven" && !confirmedAbsent;
  const refetchSnapshot = snapshot.refetch;
  useEffect(() => {
    if (stopped || !unproven) return;
    let active = true;
    const startedAt = Math.max(snapshot.dataUpdatedAt, Date.now());
    void refetchSnapshot().then((result) => {
      if (!active || !result.isSuccess || result.dataUpdatedAt < startedAt) return;
      if (joinedPresence(result.data, callId, participantId, revision) !== "present")
        setConfirmedAbsent(true);
    });
    return () => {
      active = false;
    };
  }, [callId, participantId, revision, refetchSnapshot, snapshot.dataUpdatedAt, stopped, unproven]);
  const view = unproven ? (present ?? joined?.snapshot) : snapshot.data;
  return {
    presence,
    callId,
    call: view?.call,
    missing: presence === "absent" || (presence === "unproven" && confirmedAbsent),
  };
}

/** Owns membership, expiry and departure for one meeting-window session. */
export function useMeetingLifecycle(options: LifecycleOptions) {
  const { controller, joined, onLeave, sounds, onClose, onEnded } = options;
  const membership = useMeetingMembership(options);
  const { participantId, callId, ended, endsAt, setEndReason, call, snapshot } = membership;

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
  }, [callId, ended, endsAt, leaveCall, participantId, setEndReason]);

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
  }, [callId, controller, ended, participantId, setEndReason]);

  useEffect(() => {
    if (ended) return;
    window.addEventListener("pagehide", leaveCall);
    return () => window.removeEventListener("pagehide", leaveCall);
  }, [ended, leaveCall]);

  return {
    ...membership,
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
