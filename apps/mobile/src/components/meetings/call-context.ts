import type { MeetingScope } from "@substrate/contracts/meetings/scope";

import { createContext, useContext, useSyncExternalStore } from "react";

import type { ActiveCall, CallStore } from "@/features/meetings/call-store";
import type {
  MeetingSessionView,
  NativeCallSession,
} from "@/features/meetings/use-meeting-session";

/** A call without a session means this build cannot place calls. */
export type CallSession = NativeCallSession | null;

/** The running call's view, written by the session and read by the call screen and bar. */
export function createViewStore() {
  let view: MeetingSessionView | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => view,
    set(next: MeetingSessionView | null) {
      view = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type ViewStore = ReturnType<typeof createViewStore>;

export type MeetingCalls = {
  store: CallStore<CallSession>;
  views: ViewStore;
  /** Opens a call's screen. A different call than the one running does nothing. */
  openMeeting: (scope: MeetingScope, callId?: string) => void;
  /** Ends the app's call state and leaves the call screen. */
  closeMeeting: () => void;
  setRoomVisible: (visible: boolean) => void;
};

export const MeetingCallsContext = createContext<MeetingCalls | null>(null);

export function useMeetingCalls() {
  const calls = useContext(MeetingCallsContext);
  if (!calls) throw new Error("useMeetingCalls needs the workspace's MeetingCallProvider.");
  return calls;
}

/** The call this app runs, if any. */
export function useActiveCall(): ActiveCall<CallSession> | null {
  const { store } = useMeetingCalls();
  return useSyncExternalStore(store.subscribe, store.get);
}

export function useMeetingView(): MeetingSessionView | null {
  const { views } = useMeetingCalls();
  return useSyncExternalStore(views.subscribe, views.get);
}
