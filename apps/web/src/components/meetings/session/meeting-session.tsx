import type { MeetingJoinResult } from "@substrate/contracts/meetings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { isAccessFailure } from "@/api/access-failure";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useIdleCallGuard } from "@/components/meetings/idle/idle-call";
import { MeetingMediaController } from "@/components/meetings/media/controller";
import { mediaFromSnapshot, meetingReceiverDemand } from "@/components/meetings/media/demand";
import { meetingMediaError } from "@/components/meetings/media/errors";
import { createMeetingMediaSignaling } from "@/components/meetings/media/signaling";
import type { CameraQuality } from "@/components/meetings/media/types";
import {
  useMeetingWorkspace,
  type MeetingSelection,
  type MeetingWorkspaceContextValue,
} from "@/components/meetings/meeting-context";
import { MeetingCallingMembers } from "@/components/meetings/ringing/meeting-ring-inbox";
import {
  MeetingCallBar,
  MeetingPopoutView,
  MeetingRoomView,
  type MeetingControlsProps,
} from "@/components/meetings/room/meeting-room-view";
import type { MeetingParticipantView } from "@/components/meetings/room/meeting-stage";
import { useMeetingPopout } from "@/components/meetings/room/use-meeting-popout";
import {
  MeetingDeviceDialog,
  MeetingIdleDialog,
} from "@/components/meetings/session/meeting-device-dialog";
import {
  MeetingParticipants,
  MeetingThreadChat,
} from "@/components/meetings/session/meeting-panels";
import { MeetingEnded, MeetingPrejoin } from "@/components/meetings/session/meeting-prejoin";
import { MeetingAudio, MeetingVideo } from "@/components/meetings/session/meeting-track";
import { participantConnection } from "@/components/meetings/session/participant-connection";
import { useDisposeOnUnmount } from "@/hooks/use-dispose-on-unmount";
import { useMediaDevices } from "@/hooks/use-media-devices";
import { useMediaDevicePreferences, resolveMediaDeviceId } from "@/lib/device-preferences/media";
import { queryKeys } from "@/queries/keys";
import { useMeetingActions } from "@/queries/meetings/mutations";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { cn } from "cn";
import { X } from "lucide-react";

export function MeetingWorkspaceSurface() {
  const workspace = useMeetingWorkspace();
  if (!workspace?.selection) return null;
  const { selection } = workspace;
  return (
    <MeetingSession
      key={`${selection.organizationId}:${selection.conversation.id}:${selection.threadId ?? ""}`}
      workspace={workspace}
      {...selection}
    />
  );
}

function MeetingSession({
  workspace,
  organizationId,
  conversation,
  threadId,
  callId: expectedCallId,
}: MeetingSelection & { workspace: MeetingWorkspaceContextValue }) {
  const { userId, expanded, setExpanded: onExpanded, closeMeeting: onClose } = workspace;
  const client = useQueryClient();
  const [controller] = useState(() => new MeetingMediaController());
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
        client.setQueryData(queryKeys.meeting(organizationId, conversation.id, threadId), snapshot);
      },
    );
    controller.setParticipantCount(result.snapshot.call?.participants.length ?? 1);
    void controller.attachSignaling(signaling, result.iceServers);
  };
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
  const [visibleCameraIds, setVisibleCameraIds] = useState<string[]>([]);
  const [cameraQualities, setCameraQualities] = useState<Record<string, CameraQuality>>({});
  const [stageVisible, setStageVisible] = useState(true);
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
        stageExpanded && (!!popout.target || stageVisible) && popout.visible,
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
      popout.visible,
      stageVisible,
      visibleCameraIds,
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
  // While media recovers, its error only says it is reconnecting. Your own tile shows that.
  const mediaError = media.connection === "connecting" ? null : media.error;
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
        workspace.sounds.playEvent(`${call.id}:joined:${id}`, "participant-joined");
    for (const id of previous)
      if (id !== participantId && !current.has(id))
        workspace.sounds.playEvent(`${call.id}:left:${id}`, "participant-left");
  }, [call, ended, participantId, workspace.sounds]);
  useEffect(() => {
    if (ended && callId) workspace.sounds.playEvent(`${callId}:ended`, "call-ended");
  }, [callId, ended, workspace.sounds]);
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
      connection: participantConnection(
        participant.id,
        participantId,
        connection,
        call?.tracks ?? [],
        media.remote,
      ),
      video: camera ? <MeetingVideo track={camera} local={local} mirrored={local} /> : undefined,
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
    onCamera: () => cameraIntent.mutate(!media.local.camera.intended),
    onShare: () =>
      attempt(
        media.local.screen.intended ? controller.stopScreenShare() : controller.startScreenShare(),
        "screen",
      ),
    onDevices: () => {
      popout.close();
      setDeviceSettings(true);
      attempt(refreshDevices());
    },
    onLeave: leave,
  };
  const moderationError = actions.end.error || actions.remove.error;
  let surface = (
    <MeetingPrejoin
      title={title}
      preview={
        media.local.camera.track && <MeetingVideo track={media.local.camera.track} local mirrored />
      }
      controls={controls}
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
      onJoin={() => actions.join.mutate(undefined, { onSuccess: onJoined })}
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
        error={error || mediaError}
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
          controls={controls}
          reconnecting={connection !== "connected"}
          onOpen={() => {
            if (popout.target) popout.target.focus();
            else onExpanded(true);
          }}
          onPopOut={openPopout}
          poppedOut={!!popout.target}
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
            status={error || mediaError}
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
      {deviceSettings && (
        <MeetingDeviceDialog
          userId={userId}
          devices={devices}
          sounds={workspace.sounds}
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
