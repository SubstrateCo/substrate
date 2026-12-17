import type {
  MeetingDurationMinutes,
  MeetingJoinResult,
  MeetingSnapshot,
} from "@substrate/contracts/meetings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { isAccessFailure } from "@/api/access-failure";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useIdleCallGuard } from "@/components/meetings/idle/idle-call";
import { MeetingMediaController } from "@/components/meetings/media/controller";
import { mediaFromSnapshot, meetingReceiverDemand } from "@/components/meetings/media/demand";
import { meetingMediaError } from "@/components/meetings/media/errors";
import { createMeetingMediaSignaling } from "@/components/meetings/media/signaling";
import type {
  CameraQuality,
  MeetingActiveConnectionState,
} from "@/components/meetings/media/types";
import {
  MeetingAbsentMembers,
  MeetingCallStatus,
} from "@/components/meetings/ringing/meeting-outgoing-calls";
import {
  meetingSessionDescription,
  type MeetingSessionState,
} from "@/components/meetings/room/meeting-accessibility";
import {
  MeetingRoomView,
  type MeetingControlsProps,
} from "@/components/meetings/room/meeting-room-view";
import type { MeetingParticipantView } from "@/components/meetings/room/meeting-stage";
import { MeetingTimer } from "@/components/meetings/room/meeting-timer";
import {
  MeetingDeviceDialog,
  MeetingIdleDialog,
} from "@/components/meetings/session/meeting-device-dialog";
import {
  MeetingEndAction,
  MeetingParticipants,
  MeetingThreadChat,
} from "@/components/meetings/session/meeting-panels";
import { MeetingEnded, MeetingPrejoin } from "@/components/meetings/session/meeting-prejoin";
import { MeetingAudio, MeetingVideo } from "@/components/meetings/session/meeting-track";
import { participantConnection } from "@/components/meetings/session/participant-connection";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import { openMeetingWindowChannel } from "@/components/meetings/window/meeting-window-channel";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { useDisposeOnUnmount } from "@/hooks/use-dispose-on-unmount";
import { useMediaDevices } from "@/hooks/use-media-devices";
import { useMediaDevicePreferences, resolveMediaDeviceId } from "@/lib/device-preferences/media";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { useMeetingActions } from "@/queries/meetings/mutations";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { meetingRingInboxOptions, pendingMeetingRings } from "@/queries/meetings/rings";
import { meetingPresence, writeMeetingSnapshot } from "@/queries/meetings/snapshot-order";
import { useConversationMembers } from "@/queries/messaging/conversations/conversations";
import { useRealtimeLive } from "@/queries/realtime/health";

function subscribeVisibility(changed: () => void) {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}

/**
 * Sends a heartbeat every 5 s, one at a time, until stopped. It is outside the session because
 * its `try/finally` and reassigned flags stop the React Compiler from memoising the component.
 */
function startHeartbeat(
  controller: MeetingMediaController,
  handlers: { onSuccess: () => void; onFailure: (cause: Error, failures: number) => void },
) {
  let stopped = false;
  let busy = false;
  let failures = 0;
  const heartbeat = async () => {
    if (busy) return;
    busy = true;
    try {
      await controller.heartbeat();
      failures = 0;
      if (!stopped) handlers.onSuccess();
    } catch (failure) {
      if (stopped) return;
      handlers.onFailure(
        failure instanceof Error ? failure : new Error("The meeting connection was interrupted."),
        ++failures,
      );
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => {
    void heartbeat();
  }, 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/** Runs one meeting in the meeting window, from preview to the end. */
export function MeetingSession({
  userId,
  sounds,
  organizationId,
  conversation,
  threadId,
  callId: expectedCallId,
  ringId,
  durationMinutes,
  onClose,
  onEnded,
  onJoinSuccess,
}: {
  userId: string;
  sounds: MeetingSoundController;
  organizationId: string;
  conversation: Conversation;
  threadId?: string;
  callId?: string;
  ringId?: string;
  durationMinutes?: MeetingDurationMinutes;
  onClose: () => void;
  onEnded: () => void;
  onJoinSuccess: () => void;
}) {
  const client = useQueryClient();
  const [controller] = useState(() => new MeetingMediaController());
  const [endReason, setEndReason] = useState<null | "ended" | "idle" | "removed" | "timed-out">(
    null,
  );
  const onJoined = (result: MeetingJoinResult) => {
    const callId = result.snapshot.call?.id;
    if (!callId) throw new Error("The meeting ended before you could join.");
    const signaling = createMeetingMediaSignaling(
      {
        organizationId,
        conversationId: conversation.id,
        callId,
        participantId: result.participantId,
        threadId,
      },
      (snapshot) => {
        controller.setParticipantCount(snapshot.call?.participants.length ?? 1);
        writeMeetingSnapshot(
          client,
          queryKeys.meeting(organizationId, conversation.id, threadId),
          snapshot,
        );
      },
    );
    controller.setParticipantCount(result.snapshot.call?.participants.length ?? 1);
    void controller.attachSignaling(signaling, result.iceServers);
    onJoinSuccess();
  };
  const media = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const actions = useMeetingActions(
    organizationId,
    conversation.id,
    threadId,
    expectedCallId,
    durationMinutes,
  );
  const joined = actions.join.data;
  const live = useRealtimeLive(organizationId);
  const members = useConversationMembers(organizationId, conversation, !endReason);
  const snapshot = useQuery({
    ...meetingQueryOptions(organizationId, conversation.id, joined?.participantId, threadId, live),
    enabled: !endReason,
    subscribed: !endReason,
  });
  const joinDisabled =
    snapshot.isPending || !!snapshot.error || snapshot.data.availability === "unavailable";
  const joining = useRef(false);
  const rings = useQuery({
    ...meetingRingInboxOptions(organizationId, live),
    enabled: !!ringId && !joined && !endReason,
    subscribed: !!ringId && !joined && !endReason,
  });
  const ringNow = useExpiryTime(
    !joined && !endReason ? (rings.data?.rings.map((ring) => ring.expiresAt) ?? []) : [],
  );
  const abandoned =
    !!ringId &&
    !!rings.data &&
    !pendingMeetingRings(rings.data.rings, ringNow).some(
      (ring) => ring.id === ringId && ring.callId === expectedCallId,
    );
  const cancelPreview = abandoned && !actions.join.isPending && !joined;
  useEffect(() => {
    if (!cancelPreview || joining.current) return;
    void controller.leave();
    setEndReason("ended");
    onClose();
  }, [cancelPreview, controller, onClose]);
  const canJoin = !joinDisabled && !endReason && !abandoned;
  const join = () => {
    if (!canJoin || joining.current || joined) return;
    joining.current = true;
    void sounds.activate();
    actions.join.mutate(undefined, {
      onSuccess: onJoined,
      onError: () => {
        joining.current = false;
      },
    });
  };
  const answer = useEffectEvent(join);
  const previewCallId = snapshot.data?.call?.id;
  useEffect(() => {
    if (joinDisabled || joined || actions.join.isPending) return;
    if (!previewCallId || (expectedCallId && expectedCallId !== previewCallId)) return;
    const ready = () => bridge.post({ type: "preview-ready", userId, callId: previewCallId });
    const bridge = openMeetingWindowChannel((message) => {
      if (message.type === "query") ready();
      if (
        message.type === "answer" &&
        message.userId === userId &&
        message.callId === previewCallId
      )
        answer();
    });
    ready();
    return bridge.close;
  }, [actions.join.isPending, expectedCallId, joinDisabled, joined, previewCallId, userId]);
  const [deviceSettings, setDeviceSettings] = useState(false);
  const { devices, refresh: refreshDevices } = useMediaDevices(!endReason);
  const preferences = useMediaDevicePreferences(userId);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void controller.setIntent("microphone", true).catch((failure) => {
      setError(meetingMediaError(failure, "microphone", "Couldn’t enable your microphone."));
    });
  }, [controller]);
  const windowVisible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );
  const cameraIntent = useMutation({
    mutationFn: (enabled: boolean) => controller.setIntent("camera", enabled),
    onMutate: () => setError(null),
    onError: (failure) => setError(meetingMediaError(failure, "camera")),
  });
  let cameraIssue: "blocked" | "unavailable" | null = null;
  if (cameraIntent.error)
    cameraIssue =
      cameraIntent.error.name === "NotAllowedError" || cameraIntent.error.name === "SecurityError"
        ? "blocked"
        : "unavailable";
  const [cameraQualities, setCameraQualities] = useState<Record<string, CameraQuality>>({});
  const [stageVisible, setStageVisible] = useState(true);
  const title = conversationName(conversation);
  const participantId = joined?.participantId;
  const callId = joined?.snapshot.call?.id;
  const joinRevision = joined?.snapshot.call?.revision;
  const presence =
    participantId && callId && snapshot.data
      ? meetingPresence(snapshot.data, { callId, participantId, revision: joinRevision })
      : undefined;
  const [confirmedAbsent, setConfirmedAbsent] = useState(false);
  // While an absence is confirmed, the last snapshot that listed you stays on screen.
  const [present, setPresent] = useState<MeetingSnapshot>();
  if (presence === "present" && present !== snapshot.data) setPresent(snapshot.data);
  const view =
    presence === "unproven" && !confirmedAbsent ? (present ?? snapshot.data) : snapshot.data;
  const call = view?.call;
  const participantIds = call?.participants.map((participant) => participant.id).join(",") ?? "";
  const activeScreenParticipantIds =
    call?.participants
      .filter((participant) => participant.sources.screen)
      .map((participant) => participant.id)
      .join(",") ?? "";
  const [visibleScreenParticipantIds, setVisibleScreenParticipantIds] = useState<string[]>();
  const receiverDemand = useMemo(
    () =>
      meetingReceiverDemand(
        participantIds.split(",").filter(Boolean),
        participantId,
        Object.keys(cameraQualities),
        stageVisible && windowVisible,
        {
          visibleScreenParticipantIds,
          cameraQualities,
          activeScreenParticipantIds: activeScreenParticipantIds.split(",").filter(Boolean),
        },
      ),
    [
      activeScreenParticipantIds,
      cameraQualities,
      visibleScreenParticipantIds,
      participantId,
      participantIds,
      stageVisible,
      windowVisible,
    ],
  );
  // A read that started before the join may not list you; only a later revision or a fresh read ends the call.
  const missing = presence === "absent" || (presence === "unproven" && confirmedAbsent);
  const accessLost = !!joined && isAccessFailure(snapshot.error);
  const ended = endReason !== null || missing || accessLost;
  useEffect(() => {
    if (ended) onEnded();
  }, [ended, onEnded]);
  if (!endReason && (missing || accessLost)) setEndReason(accessLost ? "removed" : "ended");
  const endsAt = call?.endsAt ?? joined?.snapshot.call?.endsAt;
  const leaveTimedCall = actions.leave.mutate;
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
      leaveTimedCall({ participantId, callId });
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [callId, controller, ended, endsAt, leaveTimedCall, participantId]);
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
    if (participantId && callId) actions.leave.mutate({ participantId, callId });
  });
  const removed =
    endReason === "removed" ||
    accessLost ||
    (endReason !== "timed-out" && missing && snapshot.data?.call?.id === callId);
  const previousParticipants = useRef<Set<string> | null>(null);
  // Only the media transport shows on your tile. Control-plane failures show in the status row.
  let connection: MeetingActiveConnectionState = "connected";
  if (media.connection === "connecting" || media.connection === "reconnecting")
    connection = media.connection;
  if (media.connection === "error") connection = "error";
  const [heartbeatFailing, setHeartbeatFailing] = useState(false);
  // The snapshot query retries once, so its error means two failed reads in a row. Lost access
  // ends the meeting instead.
  const controlWarning =
    joined && !ended && (heartbeatFailing || snapshot.error)
      ? "Can’t reach the meeting server. Retrying…"
      : null;
  useEffect(() => {
    controller.setParticipantCount(call?.participants.length ?? 1);
  }, [call?.participants.length, controller]);
  useEffect(() => {
    controller.setScreenSharing(Boolean(activeScreenParticipantIds));
  }, [activeScreenParticipantIds, controller]);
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
  const attempt = (work: Promise<unknown>, source?: "microphone" | "screen") => {
    setError(null);
    void work.catch((failure) => setError(meetingMediaError(failure, source)));
  };
  useEffect(() => {
    void controller
      .applyDevicePreferences(preferences)
      .catch((failure) =>
        setError(meetingMediaError(failure, undefined, "Couldn’t apply your device settings.")),
      );
  }, [controller, preferences]);
  useDisposeOnUnmount(controller, (media) => void media.leave());
  useEffect(() => {
    if (ended) void controller.leave();
  }, [controller, ended]);
  useEffect(() => {
    const activeParticipant = joined && participantId && !endReason;
    if (!activeParticipant || !snapshot.data) return;
    // Media keeps its last demand while an absence is confirmed.
    if (presence !== "present") return;
    const { demand, publications } = mediaFromSnapshot(snapshot.data, participantId);
    void controller.updateDemand(demand);
    void controller.setSubscriptions(receiverDemand, publications);
  }, [controller, endReason, joined, participantId, presence, receiverDemand, snapshot.data]);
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
        // One failed heartbeat is not an outage; the warning clears on the next success.
        if (failures >= 2) setHeartbeatFailing(true);
      },
    });
  }, [callId, controller, ended, participantId]);
  const participants: MeetingParticipantView[] = (call?.participants ?? []).map((participant) => {
    const member = members?.find((item) => item.actorId === participant.actorId);
    const local = participant.id === participantId;
    let camera: MediaStreamTrack | null | undefined = media.local.camera.track;
    if (!local)
      camera = participant.sources.camera
        ? media.remote.find(
            (entry) =>
              entry.publication.participantId === participant.id &&
              entry.publication.source === "camera",
          )?.track
        : null;
    return {
      id: participant.id,
      name: participant.displayName,
      image: member?.image,
      organizationName: conversation.organizations.find(
        (organization) => organization.id === member?.organizationId,
      )?.name,
      local,
      host: participant.isHost,
      microphoneEnabled: local ? media.local.microphone.intended : participant.sources.microphone,
      speaking: media.metrics?.tracks.some(
        (track) =>
          track.speaking &&
          (local ? track.direction === "send" : track.participantId === participant.id),
      ),
      connection: participantConnection(
        participant.id,
        participantId,
        connection,
        (call?.tracks ?? []).filter(
          (track) =>
            track.kind !== "video" ||
            call?.participants.find((item) => item.id === track.participantId)?.sources.camera,
        ),
        media.remote.filter((entry) => entry.publication.enabled !== false),
      ),
      video: camera ? <MeetingVideo track={camera} local={local} mirrored={local} /> : undefined,
    };
  });
  const canModerate = participants.some((participant) => participant.local && participant.host);
  const screenShares = participants.flatMap((participant) => {
    const track = participant.local
      ? media.local.screen.track
      : media.remote.find(
          (entry) =>
            entry.publication.participantId === participant.id &&
            entry.publication.source === "screen" &&
            entry.publication.enabled !== false,
        )?.track;
    if (
      participant.local ? !track : !activeScreenParticipantIds.split(",").includes(participant.id)
    )
      return [];
    return [
      {
        id: participant.id,
        name: participant.name,
        local: participant.local,
        content: track ? <MeetingVideo track={track} local={participant.local} contain /> : null,
      },
    ];
  });
  const audio = useMemo(
    () =>
      media.remote
        .filter(
          (entry) =>
            entry.publication.source === "microphone" && entry.publication.enabled !== false,
        )
        .map((entry) => entry.track),
    [media.remote],
  );
  const left = useRef(false);
  const leaveMutate = actions.leave.mutate;
  const leaveCall = useCallback(() => {
    if (left.current) return;
    left.current = true;
    void controller.leave();
    if (participantId && callId) leaveMutate({ participantId, callId });
  }, [callId, controller, leaveMutate, participantId]);
  // Closing the meeting window leaves the call.
  useEffect(() => {
    if (ended) return;
    window.addEventListener("pagehide", leaveCall);
    return () => window.removeEventListener("pagehide", leaveCall);
  }, [ended, leaveCall]);
  const leave = () => {
    leaveCall();
    onClose();
  };
  const controls: MeetingControlsProps = {
    microphoneEnabled: media.local.microphone.intended,
    cameraEnabled: media.local.camera.intended,
    sharing: media.local.screen.intended,
    onMicrophone: () =>
      attempt(controller.setIntent("microphone", !media.local.microphone.intended), "microphone"),
    onCamera: () => cameraIntent.mutate(!media.local.camera.intended),
    onShare: () =>
      attempt(
        media.local.screen.intended ? controller.stopScreenShare() : controller.startScreenShare(),
        "screen",
      ),
    onDevices: () => {
      setDeviceSettings(true);
      attempt(refreshDevices());
    },
    onLeave: leave,
  };
  const moderationError = actions.end.error || actions.remove.error;
  const outgoing =
    callId && participantId
      ? {
          organizationId,
          conversation,
          callId,
          participantId,
          presentActorIds: call?.participants.map((participant) => participant.actorId) ?? [],
        }
      : undefined;
  let sessionState: MeetingSessionState = actions.join.isPending ? "joining" : "preview";
  if (joined) sessionState = "joined";
  if (ended) sessionState = removed ? "removed" : (endReason ?? "ended");
  const accessibility = {
    id: callId ? `meeting-session-${callId}` : "meeting-session-preview",
    "aria-label": `Meeting in ${title}`,
    "aria-description": meetingSessionDescription(
      sessionState,
      media.connection === "idle" ? "connecting" : connection,
    ),
  };
  let surface = (
    <MeetingPrejoin
      accessibility={accessibility}
      preview={
        media.local.camera.track && <MeetingVideo track={media.local.camera.track} local mirrored />
      }
      controls={controls}
      durationMinutes={snapshot.data?.call ? undefined : durationMinutes}
      cameraStatus={
        !media.local.camera.intended
          ? "off"
          : cameraIssue || (cameraIntent.isPending ? "starting" : "unavailable")
      }
      pending={actions.join.isPending}
      joinDisabled={joinDisabled}
      error={
        error ||
        media.error ||
        (actions.join.error &&
          actionErrorMessage(actions.join.error, "Couldn’t join this meeting.")) ||
        snapshot.data?.unavailableReason ||
        (snapshot.error &&
          actionErrorMessage(
            snapshot.error,
            "This meeting is unavailable. Check your channel access.",
          ))
      }
      onJoin={join}
      onCancel={leave}
    />
  );
  if (ended)
    surface = (
      <MeetingEnded
        accessibility={accessibility}
        removed={removed}
        idle={endReason === "idle"}
        timedOut={endReason === "timed-out"}
        endsAt={endsAt}
        onClose={onClose}
      />
    );
  else if (joined)
    surface = (
      <MeetingRoomView
        accessibility={accessibility}
        title={title}
        timer={
          call && (
            <MeetingTimer
              startedAt={call.startedAt}
              endsAt={call.endsAt}
              pending={actions.extend.isPending}
              onAddTime={(minutes) => {
                if (callId && participantId)
                  actions.extend.mutate({ callId, participantId, minutes });
              }}
            />
          )
        }
        participants={participants}
        onVisibleParticipantsChange={setCameraQualities}
        onStageVisibleChange={setStageVisible}
        screenShares={screenShares}
        onVisibleSharesChange={setVisibleScreenParticipantIds}
        notice={outgoing && <MeetingCallStatus sounds={sounds} {...outgoing} />}
        connection={connection}
        retryMedia={Boolean(media.receptionErrors?.length)}
        error={
          error ||
          (actions.extend.error &&
            actionErrorMessage(actions.extend.error, "Couldn’t add time to this meeting.")) ||
          media.error ||
          controlWarning ||
          (media.metrics?.quality === "bad" || media.metrics?.quality === "unhealthy"
            ? "Your connection is losing media packets. Call quality may be affected."
            : null)
        }
        controls={controls}
        endAction={
          canModerate && (
            <MeetingEndAction
              pending={actions.end.isPending}
              error={
                actions.end.error &&
                actionErrorMessage(actions.end.error, "Couldn’t update this meeting.")
              }
              onEnd={() => {
                if (callId)
                  actions.end.mutate(callId, {
                    onSuccess: () => {
                      void controller.leave();
                      setEndReason("ended");
                    },
                  });
              }}
            />
          )
        }
        chat={
          call?.threadId ? (
            <MeetingThreadChat
              organizationId={organizationId}
              conversation={conversation}
              threadId={call.threadId}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <ContentNotice variant="compact" title="Call thread unavailable" />
            </div>
          )
        }
        people={
          <MeetingParticipants
            participants={participants}
            canModerate={canModerate}
            pending={actions.end.isPending || actions.remove.isPending}
            error={
              moderationError &&
              actionErrorMessage(moderationError, "Couldn’t update this meeting.")
            }
            absent={outgoing && <MeetingAbsentMembers sounds={sounds} {...outgoing} />}
            onRemove={(id) => {
              if (callId) actions.remove.mutate({ callId, participantId: id });
            }}
          />
        }
        onRetry={() => {
          setError(null);
          attempt(controller.reconnect());
          void snapshot.refetch();
        }}
      />
    );
  return (
    <>
      <MeetingAudio
        tracks={audio}
        speakerId={resolveMediaDeviceId(preferences.speakerId, "audiooutput", devices)}
      />
      {surface}
      {deviceSettings && !ended && (
        <MeetingDeviceDialog
          userId={userId}
          devices={devices}
          sounds={sounds}
          onClose={() => setDeviceSettings(false)}
        />
      )}
      {idleGuard.prompt && (
        <MeetingIdleDialog
          deadline={idleGuard.prompt.deadline}
          onStay={idleGuard.stay}
          onLeave={leave}
        />
      )}
    </>
  );
}
