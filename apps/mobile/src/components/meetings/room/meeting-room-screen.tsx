import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { useActiveCall, useMeetingCalls, useMeetingView } from "../call-context";
import { MeetingCallingMembers } from "../ringing/meeting-calling-members";
import { MeetingIdleDialog } from "../session/meeting-idle-dialog";
import { MeetingParticipantsSheet } from "../session/meeting-participants";
import { MeetingEnded, MeetingPrejoin } from "../session/meeting-prejoin";
import { MeetingControls } from "./meeting-controls";
import { MeetingStage } from "./meeting-stage";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { ScreenHeader } from "@/components/workspace/screen";
import type { MeetingSessionView } from "@/features/meetings/use-meeting-session";
import { EmptyState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { useFocusEffect } from "expo-router";
import { CircleAlert, MessageSquareText, Users, VideoOff } from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/**
 * A fixed-height row for call status, warnings and ringing. It is always present, so a status
 * change or a new warning never moves the stage below it.
 */
function MeetingStatusRow({
  participantCount,
  warning,
  action,
  children,
}: {
  participantCount: number;
  warning?: string | null;
  action?: ReactNode;
  children?: ReactNode;
}) {
  let status: ReactNode = null;
  if (warning)
    status = (
      <View accessibilityRole="alert" className="min-w-0 flex-row items-center gap-2">
        <Icon as={CircleAlert} className="size-3.5 text-warning" />
        <Text className="min-w-0 flex-1 text-xs" numberOfLines={1}>
          {warning}
        </Text>
      </View>
    );
  else if (participantCount === 1)
    status = (
      <Text className="text-xs" numberOfLines={1}>
        <Text className="text-xs font-medium">You’re the first one here </Text>
        <Text className="text-xs text-muted-foreground">
          Other channel members can join this meeting. Chat stays in the channel.
        </Text>
      </Text>
    );
  else if (participantCount > 1)
    status = (
      <Text className="text-xs text-muted-foreground" numberOfLines={1}>
        {`${participantCount} in meeting`}
      </Text>
    );
  return (
    <View className="h-11 flex-row items-center gap-3 border-b border-border px-4">
      <View className="min-w-0 flex-1">{status}</View>
      {action}
      {children}
    </View>
  );
}

function JoinedRoom({ view }: { view: MeetingSessionView }) {
  const scope = view.conversation;
  return (
    <>
      <MeetingStatusRow
        participantCount={view.participants.length}
        warning={
          view.statusWarning ||
          (view.connection === "error"
            ? "Meeting media connection lost. Reconnect to try again."
            : null)
        }
        action={
          view.connection === "error" ? (
            <Button variant="outline" size="sm" onPress={view.onRetry}>
              <Text>Reconnect</Text>
            </Button>
          ) : null
        }
      >
        {view.callId && view.participantId && scope ? (
          <MeetingCallingMembers
            organizationId={view.organizationId}
            conversation={scope}
            callId={view.callId}
            participantId={view.participantId}
            presentActorIds={view.presentActorIds}
          />
        ) : null}
      </MeetingStatusRow>
      <MeetingStage
        participants={view.participants}
        screenShare={view.screenShare}
        onVisibleParticipantsChange={view.onVisibleParticipantsChange}
      />
      <View className="border-t border-border bg-surface px-3 py-3">
        <MeetingControls
          microphoneEnabled={view.microphoneEnabled}
          cameraEnabled={view.cameraEnabled}
          speakerOn={view.speakerOn}
          onMicrophone={view.onMicrophone}
          onCamera={view.onCamera}
          onSwitchCamera={view.onSwitchCamera}
          onSpeaker={view.onSpeaker}
          onLeave={view.onLeave}
        />
      </View>
      {view.idleDeadline !== null ? (
        <MeetingIdleDialog
          deadline={view.idleDeadline}
          onStay={view.onStay}
          onLeave={view.onLeave}
        />
      ) : null}
    </>
  );
}

/**
 * The call screen: the pre-join check, the call, or how it ended. The call itself runs in the
 * workspace; leaving this screen keeps it, and the bar at the top returns here.
 */
export function MeetingRoomScreen() {
  const calls = useMeetingCalls();
  const active = useActiveCall();
  const view = useMeetingView();
  const navigation = useWorkspaceNavigation();
  const [people, setPeople] = useState(false);
  const { setRoomVisible, closeMeeting, store } = calls;
  const phase = useRef(view?.phase);
  useEffect(() => {
    phase.current = view?.phase;
  }, [view?.phase]);
  useFocusEffect(
    useCallback(() => {
      setRoomVisible(true);
      return () => {
        setRoomVisible(false);
        // Leaving before joining, or after the call ended, closes it; a joined call stays.
        if (phase.current !== "joined") store.close();
      };
    }, [setRoomVisible, store]),
  );
  const back = () => navigation.back("/messages");
  let title = view?.title || "Meeting";
  let content: ReactNode;
  if (!active)
    content = (
      <EmptyState
        icon={VideoOff}
        title="No call in progress"
        description="Start or join a call from a channel."
      />
    );
  else if (!active.session)
    content = (
      <EmptyState
        icon={VideoOff}
        title="Calls are unavailable in this version of the app"
        description="Update Substrate on this phone, then try again."
        action={
          <Button variant="outline" onPress={closeMeeting}>
            <Text>Close</Text>
          </Button>
        }
      />
    );
  else if (!view || (!view.conversation && !view.conversationError))
    content = <LoadingRows rows={2} label="Loading meeting" />;
  else if (!view.conversation)
    content = (
      <EmptyState
        icon={VideoOff}
        title="This meeting is unavailable"
        description="Check your channel access."
        action={
          <Button variant="outline" onPress={closeMeeting}>
            <Text>Close</Text>
          </Button>
        }
      />
    );
  else if (view.phase === "ended")
    content = <MeetingEnded removed={view.removed} idle={view.idle} onClose={closeMeeting} />;
  else if (view.phase === "joined") content = <JoinedRoom view={view} />;
  else
    content = (
      <MeetingPrejoin
        title={view.title}
        preview={view.preview}
        previewMirrored={view.previewMirrored}
        controls={view}
        cameraStatus={view.cameraStatus}
        pending={view.joinPending}
        joinDisabled={view.joinDisabled}
        error={view.prejoinError}
        onJoin={view.onJoin}
        onCancel={closeMeeting}
      />
    );
  if (!view?.conversation) title = "Meeting";
  const joined = view?.phase === "joined";
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top", "bottom"]} testID="meeting-screen">
      <ScreenHeader
        title={title}
        onBack={back}
        backLabel={joined ? "Back to workspace. The call continues" : "Back"}
      >
        {joined && view?.threadId ? (
          <Button
            variant="ghost"
            size="icon-sm"
            accessibilityLabel="Meeting chat"
            onPress={() => {
              if (view.conversation && view.threadId)
                navigation.openThread(view.conversation.id, view.threadId);
            }}
          >
            <Icon as={MessageSquareText} />
          </Button>
        ) : null}
        {joined && view ? (
          <Button
            variant="ghost"
            size="icon-sm"
            accessibilityLabel={`Participants, ${view.participants.length}`}
            onPress={() => setPeople(true)}
          >
            <Icon as={Users} />
          </Button>
        ) : null}
      </ScreenHeader>
      {content}
      {joined && view && people ? (
        <MeetingParticipantsSheet
          participants={view.participants}
          canModerate={view.canModerate}
          pending={view.moderationPending}
          error={view.moderationError}
          onRemove={view.onRemove}
          onEnd={view.onEnd}
          onClose={() => setPeople(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}
