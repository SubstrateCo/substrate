import type { MeetingJoinResult, MeetingSnapshot } from "@substrate/contracts/meetings";
import type { MeetingMediaController } from "@substrate/contracts/meetings/media/controller";
import {
  mediaFromSnapshot,
  meetingReceiverDemand,
} from "@substrate/contracts/meetings/media/demand";
import { meetingMediaError } from "@substrate/contracts/meetings/media/errors";
import { startHeartbeat } from "@substrate/contracts/meetings/media/idle";
import { participantConnection } from "@substrate/contracts/meetings/media/participant-connection";
import type {
  CameraQuality,
  MeetingParticipantConnection,
} from "@substrate/contracts/meetings/media/types";
import type { MeetingScope } from "@substrate/contracts/meetings/scope";
import { meetingPresence } from "@substrate/contracts/meetings/snapshot-order";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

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
import { AppState } from "react-native";

import { isMeetingAccessFailure } from "./access";
import { createIdleGuard } from "./idle-guard";
import { meetingKeys } from "./keys";
import { callAudio } from "./native/call-audio";
import { createNativeMeetingSignaling } from "./native/signaling";
import type { CameraFacing } from "./native/types";
import { meetingOptions, storeMeetingSnapshot, useMeetingActions } from "./queries";
import {
  useConversation,
  useConversationMembers,
} from "@/features/messaging/queries/conversations/use-conversations";
import type { Conversation } from "@/features/messaging/types";
import { useRealtimeLive } from "@/features/presence/use-presence";
import type { QueryScope } from "@/queries/keys";

/** What a phone call needs from the call store: its media, and which camera captures. */
export interface NativeCallSession {
  controller: MeetingMediaController;
  facing: { current: CameraFacing };
}

export type MeetingParticipantView = {
  id: string;
  actorId: string;
  name: string;
  image?: string | null;
  organizationName?: string;
  local: boolean;
  host: boolean;
  microphoneEnabled?: boolean;
  connection?: MeetingParticipantConnection;
  /** The camera track to render, local or received. */
  video?: MediaStreamTrack;
  /** The local front camera shows mirrored, as a mirror does. */
  mirrored?: boolean;
};

type LocalConnection = "connecting" | "connected" | "reconnecting" | "error";

function subscribeAppState(changed: () => void) {
  const subscription = AppState.addEventListener("change", changed);
  return () => subscription.remove();
}

/**
 * One call, from the preview to the end: the web meeting window's session, on a phone. It runs
 * in the workspace, not in the call screen, so the call continues while the person reads the
 * thread or uses another app tab. `stageVisible` says whether the call screen is in front; only
 * then does it receive video.
 */
export function useMeetingSession({
  workspace,
  scope,
  callId: expectedCallId,
  session: { controller, facing },
  stageVisible,
  onClose,
}: {
  workspace: QueryScope;
  scope: MeetingScope;
  callId?: string;
  session: NativeCallSession;
  stageVisible: boolean;
  onClose: () => void;
}) {
  const { conversationId, threadId } = scope;
  const queryScope = useMemo(
    () => ({ userId: workspace.userId, organizationId: scope.organizationId }),
    [scope.organizationId, workspace.userId],
  );
  const client = useQueryClient();
  const { conversation, error: conversationError } = useConversation(
    scope.organizationId,
    conversationId,
  );
  const media = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const actions = useMeetingActions(queryScope, conversationId, threadId, expectedCallId);
  const joined = actions.join.data;
  const live = useRealtimeLive();
  const snapshot = useQuery(
    meetingOptions(queryScope, conversationId, joined?.participantId, threadId, live),
  );
  const appActive = useSyncExternalStore(
    subscribeAppState,
    () => AppState.currentState === "active",
  );
  const [endReason, setEndReason] = useState<null | "ended" | "idle" | "removed">(null);
  const [error, setError] = useState<string | null>(null);
  const [speakerOn, setSpeakerOn] = useState(false);
  // The capture reads the ref; the preview's mirroring renders from this copy.
  const [facingShown, setFacingShown] = useState<CameraFacing>(facing.current);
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
  const onVisibleParticipantsChange = useCallback(
    (ids: string[], qualities: Record<string, CameraQuality>) => {
      setVisibleCameraIds((previous) => (previous.join(",") === ids.join(",") ? previous : ids));
      setCameraQualities((previous) =>
        JSON.stringify(previous) === JSON.stringify(qualities) ? previous : qualities,
      );
    },
    [],
  );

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
    call?.tracks
      .filter((track) => track.kind === "screen")
      .map((track) => track.participantId)
      .join(",") ?? "";
  const receiverDemand = useMemo(
    () =>
      meetingReceiverDemand(
        participantIds.split(",").filter(Boolean),
        participantId,
        visibleCameraIds,
        stageVisible && appActive,
        {
          cameraQualities,
          activeScreenParticipantIds: activeScreenParticipantIds.split(",").filter(Boolean),
        },
      ),
    [
      activeScreenParticipantIds,
      appActive,
      cameraQualities,
      participantId,
      participantIds,
      stageVisible,
      visibleCameraIds,
    ],
  );
  // A read that started before the join may not list you; only a later revision or a fresh read ends the call.
  const missing = presence === "absent" || (presence === "unproven" && confirmedAbsent);
  const accessLost = !!joined && isMeetingAccessFailure(snapshot.error);
  const ended = endReason !== null || missing || accessLost;
  const unproven = presence === "unproven" && !confirmedAbsent && !ended;
  const refetchSnapshot = snapshot.refetch;
  useEffect(() => {
    if (!unproven || !callId || !participantId) return;
    let active = true;
    const startedAt = Date.now();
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
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each new snapshot that still does not list you needs its own fresh read.
  }, [callId, joinRevision, participantId, refetchSnapshot, snapshot.dataUpdatedAt, unproven]);

  const leaveMutate = actions.leave.mutate;
  const left = useRef(false);
  const leaveCall = useCallback(() => {
    if (left.current) return;
    left.current = true;
    void controller.leave();
    if (participantId && callId) leaveMutate({ participantId, callId });
  }, [callId, controller, leaveMutate, participantId]);

  const expire = useEffectEvent(() => {
    setEndReason("idle");
    leaveCall();
  });
  const [idleGuard] = useState(() => createIdleGuard(controller, () => expire()));
  const idleDeadline = useSyncExternalStore(idleGuard.subscribe, idleGuard.getDeadline);
  const inCall = !!joined && !ended;
  useEffect(() => (inCall ? idleGuard.start() : undefined), [idleGuard, inCall]);

  // Only the media transport shows on your tile. Control-plane failures show in the status row.
  let connection: LocalConnection = "connected";
  if (media.connection === "connecting" || media.connection === "reconnecting")
    connection = media.connection;
  if (media.connection === "error") connection = "error";
  const [heartbeatFailing, setHeartbeatFailing] = useState(false);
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
    if (accessLost) void controller.leave();
  }, [accessLost, controller]);
  useEffect(() => {
    if (!joined || !participantId || !snapshot.data) return;
    if (missing) {
      void controller.leave();
      return;
    }
    // Media keeps its last demand while an absence is confirmed.
    if (presence !== "present") return;
    const { demand, publications } = mediaFromSnapshot(snapshot.data, participantId);
    void controller.updateDemand(demand);
    void controller.setSubscriptions(receiverDemand, publications);
  }, [controller, joined, missing, participantId, presence, receiverDemand, snapshot.data]);
  useEffect(() => {
    if (!participantId || !callId || ended) return;
    return startHeartbeat(controller, {
      onSuccess: () => setHeartbeatFailing(false),
      onFailure: (cause, failures) => {
        if (isMeetingAccessFailure(cause)) {
          setEndReason("removed");
          void controller.leave();
          return;
        }
        // One failed heartbeat is not an outage; the warning clears on the next success.
        if (failures >= 2) setHeartbeatFailing(true);
      },
    });
  }, [callId, controller, ended, participantId]);
  // Phone call audio: the earpiece or a headset for a voice call, the speaker for video.
  const cameraOn = media.local.camera.intended;
  const startsWithVideo = useRef(cameraOn);
  useEffect(() => {
    if (!inCall) return;
    callAudio.start(startsWithVideo.current);
    setSpeakerOn(startsWithVideo.current);
    return () => callAudio.stop();
  }, [inCall]);

  const attempt = (work: Promise<unknown>, source?: "microphone" | "camera") => {
    setError(null);
    void work.catch((failure) => {
      const cause =
        failure instanceof Error ? failure : new Error("Couldn’t update meeting media.");
      setError(meetingMediaError(cause, source));
    });
  };

  const onJoined = (result: MeetingJoinResult) => {
    const joinedCallId = result.snapshot.call?.id;
    if (!joinedCallId) throw new Error("The meeting ended before you could join.");
    const signaling = createNativeMeetingSignaling(
      {
        organizationId: scope.organizationId,
        conversationId,
        callId: joinedCallId,
        participantId: result.participantId,
        threadId,
      },
      (next) => {
        controller.setParticipantCount(next.call?.participants.length ?? 1);
        storeMeetingSnapshot(
          client,
          meetingKeys.meeting(queryScope, conversationId, threadId),
          next,
        );
      },
    );
    controller.setParticipantCount(result.snapshot.call?.participants.length ?? 1);
    startsWithVideo.current = controller.getSnapshot().local.camera.intended;
    void controller.attachSignaling(signaling, result.iceServers);
  };

  const members = useConversationMembers(
    scope.organizationId,
    conversation ?? { id: conversationId, kind: "", members: [] },
  );
  const participants: MeetingParticipantView[] = (call?.participants ?? []).map((participant) => {
    const member = members?.find((item) => item.actorId === participant.actorId);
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
      actorId: participant.actorId,
      name: participant.displayName,
      image: member && "image" in member ? member.image : undefined,
      organizationName: conversation?.organizations.find(
        (organization) =>
          member && "organizationId" in member && organization.id === member.organizationId,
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
      video: camera ?? undefined,
      mirrored: local && facingShown === "user",
    };
  });
  const remoteScreen = media.remote.find((entry) => entry.publication.source === "screen");
  const screenShare = remoteScreen
    ? {
        name:
          participants.find((item) => item.id === remoteScreen.publication.participantId)?.name ??
          "A participant",
        track: remoteScreen.track,
      }
    : undefined;
  const moderationError = actions.end.error || actions.remove.error;
  const leave = () => {
    leaveCall();
    onClose();
  };

  return {
    organizationId: scope.organizationId,
    title: conversation ? conversationName(conversation) : "",
    conversation: conversation as Conversation | undefined,
    conversationError,
    threadId: call?.threadId,
    callId,
    participantId,
    phase: ended ? ("ended" as const) : joined ? ("joined" as const) : ("prejoin" as const),
    removed:
      endReason === "removed" || accessLost || (missing && snapshot.data?.call?.id === callId),
    idle: endReason === "idle",
    participants,
    presentActorIds: call?.participants.map((participant) => participant.actorId) ?? [],
    screenShare,
    connection,
    preview: media.local.camera.track,
    previewMirrored: facingShown === "user",
    error: error || media.error,
    statusWarning: error || media.error || controlWarning,
    microphoneEnabled: media.local.microphone.intended,
    cameraEnabled: cameraOn,
    cameraStatus: !cameraOn
      ? ("off" as const)
      : cameraIssue || (cameraIntent.isPending ? ("starting" as const) : ("unavailable" as const)),
    speakerOn,
    onMicrophone: () =>
      attempt(controller.setIntent("microphone", !media.local.microphone.intended), "microphone"),
    onCamera: () => cameraIntent.mutate(!cameraOn),
    onSwitchCamera: () => {
      const next: CameraFacing = facing.current === "user" ? "environment" : "user";
      facing.current = next;
      setFacingShown(next);
      const track = media.local.camera.track;
      if (track) attempt(track.applyConstraints({ facingMode: next }), "camera");
    },
    onSpeaker: () => {
      callAudio.setSpeaker(!speakerOn);
      setSpeakerOn(!speakerOn);
    },
    joinPending: actions.join.isPending,
    joinDisabled:
      snapshot.isPending || !!snapshot.error || snapshot.data?.availability === "unavailable",
    prejoinError:
      error ||
      media.error ||
      (actions.join.error &&
        actionErrorMessage(actions.join.error, "Couldn’t join this meeting.")) ||
      snapshot.data?.unavailableReason ||
      (snapshot.error &&
        actionErrorMessage(
          snapshot.error,
          "This meeting is unavailable. Check your channel access.",
        )),
    onJoin: () => actions.join.mutate(undefined, { onSuccess: onJoined }),
    onLeave: leave,
    onClose,
    canModerate: participants.some((participant) => participant.local && participant.host),
    moderationPending: actions.end.isPending || actions.remove.isPending,
    moderationError:
      moderationError && actionErrorMessage(moderationError, "Couldn’t update this meeting."),
    onRemove: (id: string) => {
      if (callId) actions.remove.mutate({ callId, participantId: id });
    },
    onEnd: () => {
      if (callId)
        actions.end.mutate(callId, {
          onSuccess: () => {
            void controller.leave();
            setEndReason("ended");
          },
        });
    },
    idleDeadline: inCall ? idleDeadline : null,
    onStay: idleGuard.stay,
    onRetry: () => {
      setError(null);
      attempt(controller.reconnect());
      void snapshot.refetch();
    },
    onVisibleParticipantsChange,
  };
}

export type MeetingSessionView = ReturnType<typeof useMeetingSession>;
