import { MeetingMediaController } from "@substrate/contracts/meetings/media/controller";
import type { MeetingScope } from "@substrate/contracts/meetings/scope";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { View } from "react-native";

import { MeetingCallBar } from "./call-bar";
import {
  createViewStore,
  MeetingCallsContext,
  type CallSession,
  type ViewStore,
} from "./call-context";
import { meetingPath } from "./paths";
import { MeetingRingInbox } from "./ringing/meeting-ring-inbox";
import { createCallStore, type ActiveCall } from "@/features/meetings/call-store";
import { callAudio } from "@/features/meetings/native/call-audio";
import { nativeMediaEnvironment } from "@/features/meetings/native/environment";
import type { CameraFacing } from "@/features/meetings/native/types";
import { nativeWebRTC } from "@/features/meetings/native/webrtc";
import { useMeetingSession, type NativeCallSession } from "@/features/meetings/use-meeting-session";
import { useWorkspace, type Workspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";

function startSession(): CallSession {
  const webrtc = nativeWebRTC();
  if (!webrtc) return null;
  const facing: { current: CameraFacing } = { current: "user" };
  return {
    controller: new MeetingMediaController(
      undefined,
      nativeMediaEnvironment(webrtc, () => facing.current),
    ),
    facing,
  };
}

function stopSession(session: CallSession) {
  if (!session) return;
  void session.controller.leave();
  callAudio.stop();
}

/** Runs the call's session outside the call screen and publishes its view. */
function SessionRunner({
  call,
  session,
  workspace,
  stageVisible,
  views,
  onClose,
}: {
  call: ActiveCall<CallSession>;
  session: NativeCallSession;
  workspace: Workspace;
  stageVisible: boolean;
  views: ViewStore;
  onClose: () => void;
}) {
  const view = useMeetingSession({
    workspace,
    scope: call.scope,
    callId: call.callId,
    session,
    stageVisible,
    onClose,
  });
  useLayoutEffect(() => views.set(view));
  useEffect(() => () => views.set(null), [views]);
  return null;
}

/**
 * The workspace's call. On the web a call runs in its own window; on a phone it runs here, behind
 * every screen, so the person can open the call's thread or another app and come back. While the
 * call screen is not in front, a bar at the top returns to it.
 */
export function MeetingCallProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const [store] = useState(() =>
    createCallStore<CallSession>({ start: startSession, stop: stopSession }),
  );
  const [views] = useState(createViewStore);
  const active = useSyncExternalStore(store.subscribe, store.get);
  const [roomVisible, setRoomVisibleState] = useState(false);
  const roomShown = useRef(false);
  // Signing out or leaving the workspace ends the call.
  useEffect(() => () => store.close(), [store]);
  const setRoomVisible = useCallback((visible: boolean) => {
    roomShown.current = visible;
    setRoomVisibleState(visible);
  }, []);
  const closeMeeting = useCallback(() => {
    store.close();
    if (roomShown.current && router.canGoBack()) router.back();
  }, [store]);
  const openMeeting = useCallback(
    (scope: MeetingScope, callId?: string) => {
      if (store.open({ scope, callId }) === "busy") return;
      if (!roomShown.current) router.push(asHref(meetingPath));
    },
    [store],
  );
  const session = active?.session;
  return (
    <MeetingCallsContext value={{ store, views, openMeeting, closeMeeting, setRoomVisible }}>
      <View className="flex-1 bg-surface">
        {active && !roomVisible ? (
          <MeetingCallBar onReturn={() => router.push(asHref(meetingPath))} />
        ) : null}
        <View className="flex-1">{children}</View>
        <MeetingRingInbox />
      </View>
      {active && session ? (
        <SessionRunner
          key={active.key}
          call={active}
          session={session}
          workspace={workspace}
          stageVisible={roomVisible}
          views={views}
          onClose={closeMeeting}
        />
      ) : null}
    </MeetingCallsContext>
  );
}
