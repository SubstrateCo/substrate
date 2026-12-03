import type { MeetingJoinResult } from "@substrate/contracts/meetings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery } from "@tanstack/react-query";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import type { CameraQuality } from "./media/types";
import { isAccessFailure } from "@/api/access-failure";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { IconAction } from "@/components/feedback/icon-action";
import { MeetingMediaController, mediaFromSnapshot } from "@/components/meetings/media";
import { MeetingCallBar } from "@/components/meetings/meeting-call-bar";
import { MeetingCallingMembers } from "@/components/meetings/meeting-calling-members";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { MeetingDeviceDialog } from "@/components/meetings/meeting-device-dialog";
import { MeetingEnded } from "@/components/meetings/meeting-ended";
import { MeetingIdleDialog } from "@/components/meetings/meeting-idle-dialog";
import { meetingMediaError } from "@/components/meetings/meeting-media-error";
import { MeetingParticipants } from "@/components/meetings/meeting-participants";
import { MeetingPopoutView } from "@/components/meetings/meeting-popout-view";
import { MeetingPrejoin } from "@/components/meetings/meeting-prejoin";
import { meetingReceiverDemand } from "@/components/meetings/meeting-receiver-demand";
import { MeetingRoomView } from "@/components/meetings/meeting-room-view";
import { MeetingThreadChat } from "@/components/meetings/meeting-thread-chat";
import { MeetingAudio, MeetingVideo } from "@/components/meetings/meeting-track";
import type {
  MeetingControlsProps,
  MeetingParticipantView,
} from "@/components/meetings/meeting-view-types";
import { useIdleCallGuard } from "@/components/meetings/use-idle-call-guard";
import { useMeetingPopout } from "@/components/meetings/use-meeting-popout";
import { useMeetingVisibility } from "@/components/meetings/use-meeting-visibility";
import { useDisposeOnUnmount } from "@/hooks/use-dispose-on-unmount";
import { useMediaDevices } from "@/hooks/use-media-devices";
import {
  useMediaDevicePreferences,
  setMediaDevicePreference,
  resolveMediaDeviceId,
} from "@/lib/device-preferences/media";
import {
  meetingRingPreference,
  useMeetingRingPreferences,
} from "@/lib/device-preferences/meeting-ring";
import type { Conversation } from "@/lib/messaging/conversations";
import { useMeetingActions } from "@/queries/meetings/mutations";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { cn } from "cn";
import { X } from "lucide-react";

export function MeetingSession({
  userId,
  organizationId,
  conversation,
  threadId,
  expectedCallId,
  controller,
  expanded,
  onExpanded,
  onJoined,
  onClose,
}: {
  userId: string;
  organizationId: string;
  conversation: Conversation;
  threadId?: string;
  expectedCallId?: string;
  controller: MeetingMediaController;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  onJoined: (result: MeetingJoinResult) => void;
  onClose: () => void;
}) {
  const workspace = useMeetingWorkspace();
  const media = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const actions = useMeetingActions(organizationId, conversation.id, threadId, expectedCallId);
  const joined = actions.join.data;
  const snapshot = useQuery(
    meetingQueryOptions(organizationId, conversation.id, joined?.participantId, threadId),
  );
  const [endReason, setEndReason] = useState<null | "ended" | "idle" | "removed">(null);
  const [deviceSettings, setDeviceSettings] = useState(false);
  const { devices, refresh: refreshDevices } = useMediaDevices();
  const preferences = useMediaDevicePreferences(userId);
  const ringPreferences = useMeetingRingPreferences(userId);
  const [error, setError] = useState<string | null>(null);
  const returnToMain = useCallback(() => onExpanded(true), [onExpanded]);
  const popout = useMeetingPopout(returnToMain);
  const openPopout = () => {
    if (popout.open()) onExpanded(false);
    else setError("Couldn’t open the call window. Allow pop-up windows and try again.");
  };
  const cameraIntent = useMutation({
    mutationFn: (enabled: boolean) => controller.setIntent("camera", enabled),
    onMutate: () => setError(null),
    onError: (failure) =>
      setError(
        meetingMediaError(
          failure instanceof Error ? failure : new Error("Couldn’t update meeting media."),
          "camera",
        ),
      ),
  });
  let cameraIssue: "blocked" | "unavailable" | null = null;
  if (cameraIntent.error)
    cameraIssue =
      cameraIntent.error.name === "NotAllowedError" || cameraIntent.error.name === "SecurityError"
        ? "blocked"
        : "unavailable";
  const toggleCamera = () => cameraIntent.mutate(!media.local.camera.intended);
  const [visibleCameraIds, setVisibleCameraIds] = useState<string[]>([]);
  const [cameraQualities, setCameraQualities] = useState<Record<string, CameraQuality>>({});
  const [stageVisible, setStageVisible] = useState(true);
  const windowVisible = useMeetingVisibility(popout.target ?? window);
  const stageExpanded = expanded || !!popout.target;
  const onVisibleParticipantsChange = useCallback(
    (ids: string[], qualities: Record<string, CameraQuality>) => {
      setVisibleCameraIds((previous) => (previous.join(",") === ids.join(",") ? previous : ids));
      setCameraQualities(qualities);
    },
    [],
  );
  const title = conversationName(conversation);
  const participantId = joined?.participantId;
  const callId = joined?.snapshot.call?.id;
  const call = snapshot.data?.call;
  const participantIds = call?.participants.map((participant) => participant.id).join(",") ?? "";
  const activeScreenParticipantIds =
    call?.tracks
      .filter((track) => track.kind === "screen")
      .map((track) => track.participantId)
      .join(",") ?? "";
  const localSharing = Boolean(media.local.screen.track);
  const receiverDemand = useMemo(
    () =>
      meetingReceiverDemand(
        participantIds.split(",").filter(Boolean),
        participantId,
        visibleCameraIds,
        stageExpanded && (!!popout.target || stageVisible) && windowVisible,
        {
          localSharing,
          cameraQualities,
          activeScreenParticipantIds: activeScreenParticipantIds.split(",").filter(Boolean),
        },
      ),
    [
      activeScreenParticipantIds,
      cameraQualities,
      stageExpanded,
      localSharing,
      participantId,
      participantIds,
      popout.target,
      stageVisible,
      visibleCameraIds,
      windowVisible,
    ],
  );
  const missing =
    !!joined &&
    !!snapshot.data &&
    (!call ||
      call.id !== callId ||
      !call.participants.some((participant) => participant.id === participantId));
  const accessLost = !!joined && isAccessFailure(snapshot.error);
  const ended = endReason !== null || missing || accessLost;
  useEffect(() => {
    if (ended || expanded) popout.target?.close();
  }, [ended, expanded, popout.target]);
  const idleGuard = useIdleCallGuard(controller, !!joined && !ended, () => {
    setEndReason("idle");
    void controller.leave();
    if (participantId && callId) actions.leave.mutate({ participantId, callId });
  });
  const removed = endReason === "removed" || accessLost || (missing && call?.id === callId);
  const previousParticipants = useRef<Set<string> | null>(null);
  let connection: "connecting" | "connected" | "reconnecting" | "error" = "connected";
  if (snapshot.error && !accessLost) connection = "reconnecting";
  if (media.connection === "connecting") connection = media.error ? "reconnecting" : "connecting";
  if (media.connection === "error") connection = "error";
  useEffect(() => {
    controller.setParticipantCount(call?.participants.length ?? 1);
  }, [call?.participants.length, controller]);
  useEffect(() => {
    controller.setScreenSharing(Boolean(activeScreenParticipantIds));
  }, [activeScreenParticipantIds, controller]);
  useEffect(() => {
    if (!participantId || !call || ended) return;
    const current = new Set(call.participants.map((participant) => participant.id));
    const previous = previousParticipants.current;
    previousParticipants.current = current;
    if (!previous) return;
    for (const id of current)
      if (id !== participantId && !previous.has(id))
        workspace?.sounds.playEvent(`${call.id}:joined:${id}`, "participant-joined");
    for (const id of previous)
      if (id !== participantId && !current.has(id))
        workspace?.sounds.playEvent(`${call.id}:left:${id}`, "participant-left");
  }, [call, ended, participantId, workspace?.sounds]);
  useEffect(() => {
    if (ended && callId) workspace?.sounds.playEvent(`${callId}:ended`, "call-ended");
  }, [callId, ended, workspace?.sounds]);
  const attempt = (work: Promise<unknown>, source?: "microphone" | "screen") => {
    setError(null);
    void work.catch((failure) => {
      const cause =
        failure instanceof Error ? failure : new Error("Couldn’t update meeting media.");
      setError(meetingMediaError(cause, source));
    });
  };
  useEffect(() => {
    void controller
      .applyDevicePreferences(preferences)
      .catch((failure) =>
        setError(
          meetingMediaError(
            failure instanceof Error ? failure : new Error("Couldn’t apply your device settings."),
          ),
        ),
      );
  }, [controller, preferences]);
  useDisposeOnUnmount(controller, (media) => void media.leave());
  useEffect(() => {
    if (accessLost) void controller.leave();
  }, [accessLost, controller]);
  useEffect(() => {
    if (!joined || !participantId || !snapshot.data) return;
    const next = snapshot.data;
    if (
      !next.call ||
      next.call.id !== callId ||
      !next.call.participants.some((participant) => participant.id === participantId)
    ) {
      void controller.leave();
      return;
    }
    const { demand, publications } = mediaFromSnapshot(next, participantId);
    controller.observePublishedTracks(
      next.call.tracks
        .filter((track) => track.participantId === participantId)
        .map((track) => track.id),
    );
    void controller.updateDemand(demand);
    void controller.setSubscriptions(receiverDemand, publications);
  }, [callId, controller, joined, participantId, receiverDemand, snapshot.data]);
  useEffect(() => {
    if (!participantId || !callId || ended) return;
    let stopped = false;
    let busy = false;
    const heartbeat = async () => {
      if (busy) return;
      busy = true;
      try {
        await controller.heartbeat();
      } catch (failure) {
        if (stopped) return;
        const cause =
          failure instanceof Error ? failure : new Error("The meeting connection was interrupted.");
        setError(actionErrorMessage(cause, "The meeting connection was interrupted."));
        if (isAccessFailure(cause)) {
          setEndReason("removed");
          void controller.leave();
        }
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
  }, [callId, controller, ended, participantId]);
  const participants: MeetingParticipantView[] = (call?.participants ?? []).map((participant) => {
    const member = conversation.members.find((item) => item.actorId === participant.actorId);
    const local = participant.id === participantId;
    const camera = local
      ? media.local.camera.track
      : media.remote.find(
          (entry) =>
            entry.publication.participantId === participant.id &&
            entry.publication.source === "camera",
        )?.track;
    let microphoneEnabled: boolean | undefined;
    if (local) microphoneEnabled = media.local.microphone.intended;
    else if (
      call?.tracks.some((track) => track.participantId === participant.id && track.kind === "audio")
    )
      microphoneEnabled = true;
    return {
      id: participant.id,
      name: participant.displayName,
      image: member?.image,
      organizationName: conversation.organizations.find(
        (organization) => organization.id === member?.organizationId,
      )?.name,
      local,
      host: participant.isHost,
      microphoneEnabled,
      video: camera ? <MeetingVideo track={camera} local={local} /> : undefined,
    };
  });
  const remoteScreen = media.remote.find((entry) => entry.publication.source === "screen");
  let screenShare;
  if (media.local.screen.track)
    screenShare = {
      name: "You",
      content: <MeetingVideo track={media.local.screen.track} local contain />,
    };
  else if (remoteScreen)
    screenShare = {
      name:
        participants.find(
          (participant) => participant.id === remoteScreen.publication.participantId,
        )?.name ?? "A participant",
      content: <MeetingVideo track={remoteScreen.track} contain />,
    };
  const audio = useMemo(
    () =>
      media.remote
        .filter((entry) => entry.publication.source === "microphone")
        .map((entry) => entry.track),
    [media.remote],
  );
  const openDevices = () => {
    popout.close();
    setDeviceSettings(true);
    attempt(refreshDevices());
  };
  const leave = () => {
    void controller.leave();
    if (participantId && callId) actions.leave.mutate({ participantId, callId });
    onClose();
  };
  const controls: MeetingControlsProps = {
    microphoneEnabled: media.local.microphone.intended,
    cameraEnabled: media.local.camera.intended,
    sharing: media.local.screen.intended,
    onMicrophone: () =>
      attempt(controller.setIntent("microphone", !media.local.microphone.intended), "microphone"),
    onCamera: toggleCamera,
    onShare: () =>
      attempt(
        media.local.screen.intended ? controller.stopScreenShare() : controller.startScreenShare(),
        "screen",
      ),
    onDevices: openDevices,
    onLeave: leave,
  };
  const join = () => actions.join.mutate(undefined, { onSuccess: onJoined });
  const moderationError = actions.end.error || actions.remove.error;
  let surface = (
    <MeetingPrejoin
      title={title}
      preview={media.local.camera.track && <MeetingVideo track={media.local.camera.track} local />}
      microphoneEnabled={media.local.microphone.intended}
      cameraEnabled={media.local.camera.intended}
      cameraStatus={
        !media.local.camera.intended
          ? "off"
          : cameraIssue || (cameraIntent.isPending ? "starting" : "unavailable")
      }
      pending={actions.join.isPending}
      joinDisabled={
        snapshot.isPending || !!snapshot.error || snapshot.data.availability === "unavailable"
      }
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
      onMicrophone={() =>
        attempt(controller.setIntent("microphone", !media.local.microphone.intended), "microphone")
      }
      onCamera={toggleCamera}
      onDevices={openDevices}
      onJoin={join}
      onCancel={onClose}
    />
  );
  if (ended)
    surface = <MeetingEnded removed={removed} idle={endReason === "idle"} onClose={onClose} />;
  else if (joined && !popout.target)
    surface = (
      <MeetingRoomView
        title={title}
        participants={participants}
        onVisibleParticipantsChange={onVisibleParticipantsChange}
        onStageVisibleChange={setStageVisible}
        screenShare={screenShare}
        notice={
          callId &&
          participantId && (
            <MeetingCallingMembers
              organizationId={organizationId}
              conversation={conversation}
              callId={callId}
              participantId={participantId}
              presentActorIds={call?.participants.map((participant) => participant.actorId) ?? []}
            />
          )
        }
        connection={connection}
        error={error || media.error}
        controls={controls}
        chat={
          call?.threadId ? (
            <MeetingThreadChat
              organizationId={organizationId}
              conversation={conversation}
              threadId={call.threadId}
            />
          ) : (
            <ContentNotice variant="compact" title="Call thread unavailable" />
          )
        }
        people={
          <MeetingParticipants
            participants={participants}
            canModerate={participants.some((participant) => participant.local && participant.host)}
            pending={actions.end.isPending || actions.remove.isPending}
            error={
              moderationError &&
              actionErrorMessage(moderationError, "Couldn’t update this meeting.")
            }
            onRemove={(id) => {
              if (callId) actions.remove.mutate({ callId, participantId: id });
            }}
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
        }
        onMinimize={() => onExpanded(false)}
        onPopOut={openPopout}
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
      {(!expanded || popout.target) && joined && !ended && (
        <MeetingCallBar
          title={title}
          count={participants.length}
          microphoneEnabled={media.local.microphone.intended}
          cameraEnabled={media.local.camera.intended}
          sharing={media.local.screen.intended}
          onCamera={toggleCamera}
          onStopSharing={() => attempt(controller.stopScreenShare(), "screen")}
          reconnecting={connection !== "connected"}
          onMicrophone={() =>
            attempt(
              controller.setIntent("microphone", !media.local.microphone.intended),
              "microphone",
            )
          }
          onOpen={() => {
            if (popout.target) popout.target.focus();
            else onExpanded(true);
          }}
          onPopOut={openPopout}
          poppedOut={!!popout.target}
          onLeave={leave}
        />
      )}
      {popout.target &&
        joined &&
        !ended &&
        createPortal(
          <MeetingPopoutView
            title={title}
            participants={participants}
            screenShare={screenShare}
            onVisibleParticipantsChange={onVisibleParticipantsChange}
            status={error || media.error || (connection !== "connected" ? "Reconnecting…" : null)}
            onReturn={() => popout.close()}
            controls={controls}
          />,
          popout.target.document.body,
        )}
      <div
        className={cn(
          "absolute inset-0 z-30 flex min-h-0 min-w-0 flex-col bg-surface",
          (!expanded || popout.target) && !ended && joined && "hidden",
        )}
      >
        {!joined && !ended && (
          <div className="flex shrink-0 justify-end px-3 pt-3">
            <IconAction label="Close meeting preview" onClick={onClose}>
              <X />
            </IconAction>
          </div>
        )}
        {!popout.target && surface}
      </div>
      {deviceSettings && workspace && (
        <MeetingDeviceDialog
          devices={devices}
          microphoneId={preferences.microphoneId}
          cameraId={preferences.cameraId}
          speakerId={preferences.speakerId}
          onSpeaker={(id) => setMediaDevicePreference(userId, "speakerId", id)}
          onMicrophone={(id) => {
            setMediaDevicePreference(userId, "microphoneId", id);
          }}
          onCamera={(id) => {
            setMediaDevicePreference(userId, "cameraId", id);
          }}
          onClose={() => setDeviceSettings(false)}
          ringVolume={ringPreferences.volume}
          ringSpeakerId={ringPreferences.speakerId}
          onRingVolume={(volume) => {
            const preference = meetingRingPreference(userId);
            preference.write({ ...preference.read(), volume });
          }}
          onRingSpeaker={(speakerId) => {
            const preference = meetingRingPreference(userId);
            preference.write({ ...preference.read(), speakerId });
          }}
          sounds={workspace.sounds}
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
