import type { MeetingDurationMinutes, MeetingJoinResult } from "@substrate/contracts/meetings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { logMeeting, meetingDiagnosticFailure } from "@/components/meetings/diagnostics";
import { MeetingMediaController } from "@/components/meetings/media/controller";
import {
  mediaFromSnapshot,
  meetingReceiverDemand,
  participantConnection,
} from "@/components/meetings/media/demand";
import { meetingMediaError } from "@/components/meetings/media/errors";
import { createMeetingMediaSignaling } from "@/components/meetings/media/signaling";
import {
  MeetingSpeakingProvider,
  useMeetingSpeakingStore,
} from "@/components/meetings/media/speaking";
import type {
  CameraQuality,
  MeetingActiveConnectionState,
} from "@/components/meetings/media/types";
import {
  MeetingAbsentMembers,
  MeetingCallStatus,
  MeetingOutgoingCalls,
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
import { MeetingSessionProvider } from "@/components/meetings/session/meeting-session-context";
import { MeetingAudio, MeetingVideo } from "@/components/meetings/session/meeting-track";
import { useMeetingLifecycle } from "@/components/meetings/session/use-meeting-lifecycle";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import { openMeetingWindowChannel } from "@/components/meetings/window/meeting-window-channel";
import { useDisposeOnUnmount } from "@/hooks/lifecycle/use-dispose-on-unmount";
import { useMediaDevices } from "@/hooks/media/use-media-devices";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { resolveMediaDeviceId, useMediaDevicePreferences } from "@/lib/device-preferences/media";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { useMeetingActions } from "@/queries/meetings/mutations";
import { meetingRingInboxOptions, pendingMeetingRings } from "@/queries/meetings/rings";
import { writeMeetingSnapshot } from "@/queries/meetings/snapshot-order";
import { useConversationMembers } from "@/queries/messaging/conversations/conversations";
import { useRealtimeLive } from "@/queries/realtime/health";

const subscribeVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const errText = (err: Error | null | undefined, fallback: string) =>
  err ? actionErrorMessage(err, fallback) : null;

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
  const lifecycle = useMeetingLifecycle({
    organizationId,
    conversationId: conversation.id,
    threadId,
    live,
    controller,
    joined,
    onLeave: actions.leave.mutate,
    sounds,
    onClose,
    onEnded,
  });
  const { snapshot, call, participantId, callId, presence, endReason, setEndReason, ended, leave } =
    lifecycle;
  const members = useConversationMembers(organizationId, conversation, !endReason);
  const joinDisabled =
    snapshot.isPending || !!snapshot.error || snapshot.data.availability === "unavailable";
  const joining = useRef(false);

  const watchRing = Boolean(ringId && !joined && !endReason);
  const rings = useQuery({
    ...meetingRingInboxOptions(organizationId, live),
    enabled: watchRing,
    subscribed: watchRing,
  });
  const ringNow = useExpiryTime(watchRing ? (rings.data?.rings.map((r) => r.expiresAt) ?? []) : []);
  const abandoned =
    !!ringId &&
    !!rings.data &&
    !pendingMeetingRings(rings.data.rings, ringNow).some(
      (r) => r.id === ringId && r.callId === expectedCallId,
    );
  const cancelPreview = abandoned && !actions.join.isPending && !joined;
  const previewCallId = snapshot.data?.call?.id;
  useEffect(() => {
    logMeeting("preview-state", {
      callId: expectedCallId,
      ringId,
      joinDisabled,
      ended: !!endReason,
      abandoned,
      joined: !!joined,
      pending: actions.join.isPending,
      snapshotError: !!snapshot.error,
      matchingCall: !!previewCallId && previewCallId === expectedCallId,
      ...(snapshot.error && meetingDiagnosticFailure(snapshot.error)),
    });
  }, [
    abandoned,
    actions.join.isPending,
    endReason,
    expectedCallId,
    joinDisabled,
    joined,
    ringId,
    previewCallId,
    snapshot.error,
  ]);
  useEffect(() => {
    if (!cancelPreview || joining.current) return;
    void controller.leave();
    setEndReason("ended");
    onClose();
  }, [cancelPreview, controller, onClose, setEndReason]);

  const onJoined = (result: MeetingJoinResult) => {
    logMeeting("join-succeeded", { callId: result.snapshot.call?.id, ringId });
    const joinedCallId = result.snapshot.call?.id;
    if (!joinedCallId) throw new Error("The meeting ended before you could join.");
    const signaling = createMeetingMediaSignaling(
      {
        organizationId,
        conversationId: conversation.id,
        callId: joinedCallId,
        participantId: result.participantId,
        threadId,
      },
      (next) => {
        controller.setParticipantCount(next.call?.participants.length ?? 1);
        writeMeetingSnapshot(
          client,
          queryKeys.meeting(organizationId, conversation.id, threadId),
          next,
        );
      },
    );
    controller.setParticipantCount(result.snapshot.call?.participants.length ?? 1);
    void controller.attachSignaling(signaling, result.iceServers);
    onJoinSuccess();
  };
  const join = () => {
    const cannotJoin = joinDisabled || !!endReason || abandoned;
    const alreadyJoinedOrJoining = joining.current || !!joined;
    if (cannotJoin || alreadyJoinedOrJoining) {
      logMeeting("join-blocked", {
        callId: expectedCallId,
        ringId,
        joinDisabled,
        ended: !!endReason,
        abandoned,
        pending: joining.current,
        joined: !!joined,
      });
      return;
    }
    joining.current = true;
    logMeeting("join-started", { callId: expectedCallId, ringId });
    void sounds.activate();
    actions.join.mutate(undefined, {
      onSuccess: onJoined,
      onError: (error) => {
        logMeeting("join-failed", {
          callId: expectedCallId,
          ringId,
          ...meetingDiagnosticFailure(error),
        });
        joining.current = false;
      },
    });
  };
  const answer = useEffectEvent(join);
  useEffect(() => {
    if (joinDisabled || joined || actions.join.isPending) return;
    if (!previewCallId || (expectedCallId && expectedCallId !== previewCallId)) return;
    const ready = () => {
      logMeeting("preview-ready", { callId: previewCallId });
      bridge.post({ type: "preview-ready", userId, callId: previewCallId });
    };
    const bridge = openMeetingWindowChannel((msg) => {
      if (msg.type === "query") ready();
      if (msg.type === "answer") {
        logMeeting("answer-received", {
          callId: previewCallId,
          matchingUser: msg.userId === userId,
          matchingCall: msg.callId === previewCallId,
        });
        if (msg.userId === userId && msg.callId === previewCallId) answer();
      }
    });
    ready();
    return bridge.close;
  }, [actions.join.isPending, expectedCallId, joinDisabled, joined, previewCallId, userId]);

  const [deviceSettings, setDeviceSettings] = useState(false);
  const { devices, refresh: refreshDevices } = useMediaDevices(!endReason);
  const preferences = useMediaDevicePreferences(userId);
  const [error, setError] = useState<string | null>(null);
  const attempt = (work: Promise<unknown>, source?: "microphone" | "screen") => {
    setError(null);
    void work.catch((f) => setError(meetingMediaError(f, source)));
  };
  useEffect(() => {
    void controller
      .setIntent("microphone", true)
      .catch((f) =>
        setError(meetingMediaError(f, "microphone", "Couldn’t enable your microphone.")),
      );
  }, [controller]);
  useEffect(() => {
    void controller
      .applyDevicePreferences(preferences)
      .catch((f) =>
        setError(meetingMediaError(f, undefined, "Couldn’t apply your device settings.")),
      );
  }, [controller, preferences]);
  useDisposeOnUnmount(controller, (m) => void m.leave());

  const windowVisible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );
  const cameraIntent = useMutation({
    mutationFn: (enabled: boolean) => controller.setIntent("camera", enabled),
    onMutate: () => setError(null),
    onError: (f) => setError(meetingMediaError(f, "camera")),
  });
  const [cameraQualities, setCameraQualities] = useState<Record<string, CameraQuality>>({});
  const [stageVisible, setStageVisible] = useState(true);
  const [visibleScreenParticipantIds, setVisibleScreenParticipantIds] = useState<string[]>();

  const title = conversationName(conversation);
  const callParticipants = useMemo(() => call?.participants ?? [], [call?.participants]);
  const activeScreenIds = useMemo(
    () => callParticipants.filter((p) => p.sources.screen).map((p) => p.id),
    [callParticipants],
  );
  const receiverDemand = useMemo(
    () =>
      meetingReceiverDemand(
        callParticipants.map((p) => p.id),
        participantId,
        Object.keys(cameraQualities),
        stageVisible && windowVisible,
        {
          visibleScreenParticipantIds,
          cameraQualities,
          activeScreenParticipantIds: activeScreenIds,
        },
      ),
    [
      activeScreenIds,
      callParticipants,
      cameraQualities,
      participantId,
      stageVisible,
      visibleScreenParticipantIds,
      windowVisible,
    ],
  );
  useEffect(() => {
    controller.setParticipantCount(callParticipants.length || 1);
    controller.setScreenSharing(activeScreenIds.length > 0);
  }, [activeScreenIds.length, callParticipants.length, controller]);
  useEffect(() => {
    if (!joined || !participantId || endReason) return;
    if (!snapshot.data || presence !== "present") return;
    const { demand, publications } = mediaFromSnapshot(snapshot.data, participantId);
    void controller.updateDemand(demand);
    void controller.setSubscriptions(receiverDemand, publications);
  }, [controller, endReason, joined, participantId, presence, receiverDemand, snapshot.data]);

  let connection: MeetingActiveConnectionState = "connected";
  if (
    media.connection === "connecting" ||
    media.connection === "reconnecting" ||
    media.connection === "error"
  )
    connection = media.connection;

  const speakingStore = useMeetingSpeakingStore(controller, {
    active: Boolean(joined && !ended && windowVisible),
    localParticipantId: participantId,
    unmutedParticipantIds: callParticipants.flatMap((p) =>
      (p.id === participantId ? media.local.microphone.intended : p.sources.microphone)
        ? [p.id]
        : [],
    ),
  });

  const memberByActor = new Map(members?.map((m) => [m.actorId, m]));
  const orgById = new Map(conversation.organizations.map((o) => [o.id, o.name]));
  const remoteEnabled = media.remote.filter((e) => e.publication.enabled !== false);
  const cameraOnById = new Map(callParticipants.map((p) => [p.id, p.sources.camera]));
  const activeTracks = (call?.tracks ?? []).filter(
    (t) => t.kind !== "video" || cameraOnById.get(t.participantId),
  );
  const remoteTrack = (id: string, source: "camera" | "screen") =>
    (source === "screen" ? remoteEnabled : media.remote).find(
      (e) => e.publication.participantId === id && e.publication.source === source,
    )?.track;

  const participants: MeetingParticipantView[] = callParticipants.map((p) => {
    const member = memberByActor.get(p.actorId);
    const local = p.id === participantId;
    const remoteCamera = p.sources.camera ? remoteTrack(p.id, "camera") : null;
    const camera = local ? media.local.camera.track : remoteCamera;
    return {
      id: p.id,
      name: p.displayName,
      image: member?.image,
      organizationName: member?.organizationId ? orgById.get(member.organizationId) : undefined,
      local,
      host: p.isHost,
      microphoneEnabled: local ? media.local.microphone.intended : p.sources.microphone,
      connection: participantConnection(
        p.id,
        participantId,
        connection,
        activeTracks,
        remoteEnabled,
      ),
      video: camera ? <MeetingVideo track={camera} local={local} mirrored={local} /> : undefined,
    };
  });
  const canModerate = participants.some((p) => p.local && p.host);
  const activeScreenSet = new Set(activeScreenIds);
  const screenShares = participants.flatMap((p) => {
    const track = p.local ? media.local.screen.track : remoteTrack(p.id, "screen");
    if (p.local ? !track : !activeScreenSet.has(p.id)) return [];
    return [
      {
        id: p.id,
        name: p.name,
        local: p.local,
        content: track ? <MeetingVideo track={track} local={p.local} contain /> : null,
      },
    ];
  });
  const audio = useMemo(
    () =>
      media.remote
        .filter((e) => e.publication.source === "microphone" && e.publication.enabled !== false)
        .map((e) => e.track),
    [media.remote],
  );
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

  let sessionState: MeetingSessionState = actions.join.isPending ? "joining" : "preview";
  if (joined) sessionState = "joined";
  if (ended) sessionState = lifecycle.removed ? "removed" : (endReason ?? "ended");
  const accessibility = {
    id: callId ? `meeting-session-${callId}` : "meeting-session-preview",
    "aria-label": `Meeting in ${title}`,
    "aria-description": meetingSessionDescription(
      sessionState,
      media.connection === "idle" ? "connecting" : connection,
    ),
  };

  let surface;
  if (ended) {
    surface = (
      <MeetingEnded
        accessibility={accessibility}
        removed={lifecycle.removed}
        idle={endReason === "idle"}
        timedOut={endReason === "timed-out"}
        endsAt={lifecycle.endsAt}
        onClose={onClose}
      />
    );
  } else if (joined) {
    const poorQuality =
      media.metrics?.quality === "bad" || media.metrics?.quality === "unhealthy"
        ? "Your connection is losing media packets. Call quality may be affected."
        : null;
    const outgoing =
      callId && participantId
        ? {
            organizationId,
            conversation,
            callId,
            participantId,
            presentActorIds: callParticipants.map((p) => p.actorId),
          }
        : undefined;
    const room = (
      <MeetingRoomView
        timer={
          call && (
            <MeetingTimer
              startedAt={call.startedAt}
              endsAt={call.endsAt}
              pending={actions.extend.isPending}
              onAddTime={(minutes) =>
                callId && participantId && actions.extend.mutate({ callId, participantId, minutes })
              }
            />
          )
        }
        notice={outgoing && <MeetingCallStatus />}
        endAction={
          canModerate && (
            <MeetingEndAction
              pending={actions.end.isPending}
              error={errText(actions.end.error, "Couldn’t update this meeting.")}
              onEnd={() =>
                callId &&
                actions.end.mutate(callId, {
                  onSuccess: () => {
                    void controller.leave();
                    setEndReason("ended");
                  },
                })
              }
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
            canModerate={canModerate}
            pending={actions.end.isPending || actions.remove.isPending}
            error={errText(
              actions.end.error || actions.remove.error,
              "Couldn’t update this meeting.",
            )}
            absent={outgoing && <MeetingAbsentMembers />}
            onRemove={(id) => callId && actions.remove.mutate({ callId, participantId: id })}
          />
        }
      />
    );
    surface = (
      <MeetingSpeakingProvider value={speakingStore}>
        <MeetingSessionProvider
          value={{
            title,
            accessibility,
            connection,
            error:
              error ||
              errText(actions.extend.error, "Couldn’t add time to this meeting.") ||
              media.error ||
              lifecycle.controlWarning ||
              poorQuality,
            retryMedia: Boolean(media.receptionErrors?.length),
            onRetry: () => {
              setError(null);
              attempt(controller.reconnect());
              void snapshot.refetch();
            },
            controls,
            participants,
            screenShares,
            onVisibleParticipantsChange: setCameraQualities,
            onVisibleSharesChange: setVisibleScreenParticipantIds,
            onStageVisibleChange: setStageVisible,
            sounds,
          }}
        >
          {outgoing ? <MeetingOutgoingCalls {...outgoing}>{room}</MeetingOutgoingCalls> : room}
        </MeetingSessionProvider>
      </MeetingSpeakingProvider>
    );
  } else {
    let cameraStatus: "off" | "starting" | "blocked" | "unavailable" = "unavailable";
    if (!media.local.camera.intended) cameraStatus = "off";
    else if (cameraIntent.error)
      cameraStatus =
        cameraIntent.error.name === "NotAllowedError" || cameraIntent.error.name === "SecurityError"
          ? "blocked"
          : "unavailable";
    else if (cameraIntent.isPending) cameraStatus = "starting";
    surface = (
      <MeetingPrejoin
        accessibility={accessibility}
        preview={
          media.local.camera.track && (
            <MeetingVideo track={media.local.camera.track} local mirrored />
          )
        }
        controls={controls}
        durationMinutes={snapshot.data?.call ? undefined : durationMinutes}
        cameraStatus={cameraStatus}
        pending={actions.join.isPending}
        joinDisabled={joinDisabled}
        error={
          error ||
          media.error ||
          errText(actions.join.error, "Couldn’t join this meeting.") ||
          snapshot.data?.unavailableReason ||
          errText(snapshot.error, "This meeting is unavailable. Check your channel access.")
        }
        onJoin={join}
        onCancel={leave}
      />
    );
  }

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
      {lifecycle.idleGuard.prompt && (
        <MeetingIdleDialog
          deadline={lifecycle.idleGuard.prompt.deadline}
          onStay={lifecycle.idleGuard.stay}
          onLeave={leave}
        />
      )}
    </>
  );
}
