import type { MeetingDurationMinutes, MeetingJoinResult } from "@substrate/contracts/meetings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";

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
  MeetingMediaState,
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
const errText = (err: Error | null, fallback: string) =>
  err ? actionErrorMessage(err, fallback) : null;

type SessionProps = {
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
};
type Lifecycle = ReturnType<typeof useMeetingLifecycle>;
type Actions = ReturnType<typeof useMeetingActions>;

function useMeetingJoin(
  {
    userId,
    sounds,
    organizationId,
    conversation,
    threadId,
    callId: expectedCallId,
    ringId,
    onClose,
    onJoinSuccess,
  }: SessionProps,
  controller: MeetingMediaController,
  actions: Actions,
  { snapshot, endReason, setEndReason }: Lifecycle,
  live: boolean,
) {
  const client = useQueryClient();
  const joined = actions.join.data;
  const joinDisabled =
    snapshot.isPending || !!snapshot.error || snapshot.data.availability === "unavailable";
  const joining = useRef(false);

  const abandoned = useAbandonedRing(
    organizationId,
    live,
    ringId,
    expectedCallId,
    !joined && !endReason,
  );
  const idlePreview = !actions.join.isPending && !joined;
  const cancelPreview = abandoned && idlePreview;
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
  usePreviewChannel(userId, expectedCallId, previewCallId, joinDisabled || !idlePreview, join);
  return { join, joinDisabled };
}

function useAbandonedRing(
  organizationId: string,
  live: boolean,
  ringId: string | undefined,
  expectedCallId: string | undefined,
  preview: boolean,
) {
  const watchRing = Boolean(ringId && preview);
  const rings = useQuery({
    ...meetingRingInboxOptions(organizationId, live),
    enabled: watchRing,
    subscribed: watchRing,
  });
  const ringNow = useExpiryTime(watchRing ? (rings.data?.rings.map((r) => r.expiresAt) ?? []) : []);
  return (
    !!ringId &&
    !!rings.data &&
    !pendingMeetingRings(rings.data.rings, ringNow).some(
      (r) => r.id === ringId && r.callId === expectedCallId,
    )
  );
}

function usePreviewChannel(
  userId: string,
  expectedCallId: string | undefined,
  previewCallId: string | undefined,
  disabled: boolean,
  join: () => void,
) {
  const answer = useEffectEvent(join);
  useEffect(() => {
    if (disabled) return;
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
  }, [disabled, expectedCallId, previewCallId, userId]);
}

function useMeetingDevices(
  userId: string,
  controller: MeetingMediaController,
  media: MeetingMediaState,
  { endReason, leave, snapshot }: Lifecycle,
) {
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
  const cameraIntent = useMutation({
    mutationFn: (enabled: boolean) => controller.setIntent("camera", enabled),
    onMutate: () => setError(null),
    onError: (f) => setError(meetingMediaError(f, "camera")),
  });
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
  return {
    controls,
    cameraIntent,
    devices,
    deviceSettings,
    setDeviceSettings,
    error,
    speakerId: resolveMediaDeviceId(preferences.speakerId, "audiooutput", devices),
    onRetry: () => {
      attempt(controller.reconnect());
      void snapshot.refetch();
    },
  };
}

function useStageMedia(
  controller: MeetingMediaController,
  participants: MeetingParticipantView[],
  { call, snapshot, participantId, presence, ended }: Lifecycle,
  joined: boolean,
) {
  const windowVisible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );
  const [cameraQualities, setCameraQualities] = useState<Record<string, CameraQuality>>({});
  const [stageVisible, setStageVisible] = useState(true);
  const [visibleScreenParticipantIds, setVisibleScreenParticipantIds] = useState<string[]>();

  const callParticipants = call?.participants ?? [];
  const sharing = callParticipants.some((p) => p.sources.screen);
  useEffect(() => {
    controller.setParticipantCount(callParticipants.length || 1);
    controller.setScreenSharing(sharing);
  }, [sharing, callParticipants.length, controller]);
  useEffect(() => {
    if (!joined || !participantId || ended) return;
    if (!snapshot.data || presence !== "present") return;
    const currentParticipants = call?.participants ?? [];
    const receiverDemand = meetingReceiverDemand(
      currentParticipants.map((p) => p.id),
      participantId,
      Object.keys(cameraQualities),
      stageVisible && windowVisible,
      {
        visibleScreenParticipantIds,
        cameraQualities,
        activeScreenParticipantIds: currentParticipants
          .filter((p) => p.sources.screen)
          .map((p) => p.id),
      },
    );
    const { demand, publications } = mediaFromSnapshot(snapshot.data, participantId);
    void controller.updateDemand(demand);
    void controller.setSubscriptions(receiverDemand, publications);
  }, [
    call?.participants,
    cameraQualities,
    controller,
    ended,
    joined,
    participantId,
    presence,
    snapshot.data,
    stageVisible,
    visibleScreenParticipantIds,
    windowVisible,
  ]);

  const speakingStore = useMeetingSpeakingStore(controller, {
    active: Boolean(joined && !ended && windowVisible),
    localParticipantId: participantId,
    unmutedParticipantIds: participants.flatMap((p) => (p.microphoneEnabled ? [p.id] : [])),
  });

  return {
    speakingStore,
    visibility: {
      onVisibleParticipantsChange: setCameraQualities,
      onVisibleSharesChange: setVisibleScreenParticipantIds,
      onStageVisibleChange: setStageVisible,
    },
  };
}

function meetingRoster(
  conversation: Conversation,
  members: ReturnType<typeof useConversationMembers>,
  { call, participantId }: Lifecycle,
  media: MeetingMediaState,
  connection: MeetingActiveConnectionState,
) {
  const callParticipants = call?.participants ?? [];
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
  const screenShares = callParticipants.flatMap((p) => {
    const local = p.id === participantId;
    const track = local ? media.local.screen.track : remoteTrack(p.id, "screen");
    if (local ? !track : !p.sources.screen) return [];
    return [
      {
        id: p.id,
        name: p.displayName,
        local,
        content: track ? <MeetingVideo track={track} local={local} contain /> : null,
      },
    ];
  });
  const audio = remoteEnabled
    .filter((e) => e.publication.source === "microphone")
    .map((e) => e.track);
  return { participants, screenShares, audio };
}

function sessionAccessibility(
  title: string,
  { callId, ended, endReason, removed }: Lifecycle,
  actions: Actions,
  connection: MeetingActiveConnectionState,
) {
  let sessionState: MeetingSessionState = actions.join.isPending ? "joining" : "preview";
  if (actions.join.data) sessionState = "joined";
  if (ended) sessionState = removed ? "removed" : (endReason ?? "ended");
  return {
    id: callId ? `meeting-session-${callId}` : "meeting-session-preview",
    "aria-label": `Meeting in ${title}`,
    "aria-description": meetingSessionDescription(sessionState, connection),
  };
}

function JoinedRoom({
  organizationId,
  conversation,
  lifecycle,
  actions,
  controller,
}: Pick<SessionProps, "organizationId" | "conversation"> & {
  lifecycle: Lifecycle;
  actions: Actions;
  controller: MeetingMediaController;
}) {
  const { call, callId, participantId, setEndReason } = lifecycle;
  const participants = call?.participants ?? [];
  const canModerate = participants.some((p) => p.id === participantId && p.isHost);
  const outgoing =
    callId && participantId
      ? {
          organizationId,
          conversation,
          callId,
          participantId,
          presentActorIds: participants.map((p) => p.actorId),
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
  return outgoing ? <MeetingOutgoingCalls {...outgoing}>{room}</MeetingOutgoingCalls> : room;
}

function roomError(
  error: string | null,
  actions: Actions,
  media: MeetingMediaState,
  warning: Lifecycle["controlWarning"],
) {
  const quality = media.metrics?.quality;
  const poorQuality =
    quality === "bad" || quality === "unhealthy"
      ? "Your connection is losing media packets. Call quality may be affected."
      : null;
  return (
    error ||
    errText(actions.extend.error, "Couldn’t add time to this meeting.") ||
    media.error ||
    warning ||
    poorQuality
  );
}

function previewCameraStatus(
  cameraIntent: ReturnType<typeof useMeetingDevices>["cameraIntent"],
  intended: boolean,
) {
  if (cameraIntent.error)
    return cameraIntent.error.name === "NotAllowedError" ||
      cameraIntent.error.name === "SecurityError"
      ? "blocked"
      : "unavailable";
  if (!intended) return "off";
  return cameraIntent.isPending ? "starting" : "unavailable";
}

function previewError(
  error: string | null,
  media: MeetingMediaState,
  actions: Actions,
  snapshot: Lifecycle["snapshot"],
) {
  return (
    error ||
    media.error ||
    errText(actions.join.error, "Couldn’t join this meeting.") ||
    snapshot.data?.unavailableReason ||
    errText(snapshot.error, "This meeting is unavailable. Check your channel access.")
  );
}

/** Runs one meeting in the meeting window, from preview to the end. */
export function MeetingSession(props: SessionProps) {
  const {
    userId,
    sounds,
    organizationId,
    conversation,
    threadId,
    durationMinutes,
    onClose,
    onEnded,
  } = props;
  const [controller] = useState(() => new MeetingMediaController());
  const media = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const actions = useMeetingActions(
    organizationId,
    conversation.id,
    threadId,
    props.callId,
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
  const { snapshot, endReason, ended, leave } = lifecycle;
  const members = useConversationMembers(organizationId, conversation, !endReason);
  const { join, joinDisabled } = useMeetingJoin(props, controller, actions, lifecycle, live);
  const device = useMeetingDevices(userId, controller, media, lifecycle);
  const connection =
    media.connection === "idle" || media.connection === "left" ? "connected" : media.connection;
  const { participants, screenShares, audio } = meetingRoster(
    conversation,
    members,
    lifecycle,
    media,
    connection,
  );
  const { speakingStore, visibility } = useStageMedia(
    controller,
    participants,
    lifecycle,
    !!joined,
  );
  const title = conversationName(conversation);
  const accessibility = sessionAccessibility(
    title,
    lifecycle,
    actions,
    media.connection === "idle" ? "connecting" : connection,
  );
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
    surface = (
      <MeetingSpeakingProvider value={speakingStore}>
        <MeetingSessionProvider
          value={{
            title,
            accessibility,
            connection,
            error: roomError(device.error, actions, media, lifecycle.controlWarning),
            retryMedia: Boolean(media.receptionErrors?.length),
            onRetry: device.onRetry,
            controls: device.controls,
            participants,
            screenShares,
            ...visibility,
            sounds,
          }}
        >
          <JoinedRoom
            organizationId={organizationId}
            conversation={conversation}
            lifecycle={lifecycle}
            actions={actions}
            controller={controller}
          />
        </MeetingSessionProvider>
      </MeetingSpeakingProvider>
    );
  } else {
    surface = (
      <MeetingPrejoin
        accessibility={accessibility}
        preview={
          media.local.camera.track && (
            <MeetingVideo track={media.local.camera.track} local mirrored />
          )
        }
        controls={device.controls}
        durationMinutes={snapshot.data?.call ? undefined : durationMinutes}
        cameraStatus={previewCameraStatus(device.cameraIntent, media.local.camera.intended)}
        pending={actions.join.isPending}
        joinDisabled={joinDisabled}
        error={previewError(device.error, media, actions, snapshot)}
        onJoin={join}
        onCancel={leave}
      />
    );
  }

  return (
    <>
      <MeetingAudio tracks={audio} speakerId={device.speakerId} />
      {surface}
      {device.deviceSettings && !ended && (
        <MeetingDeviceDialog
          userId={userId}
          devices={device.devices}
          sounds={sounds}
          onClose={() => device.setDeviceSettings(false)}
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
