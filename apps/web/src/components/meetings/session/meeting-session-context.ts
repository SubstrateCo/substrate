import { createContext, useContext } from "react";

import type {
  CameraQuality,
  MeetingActiveConnectionState,
} from "@/components/meetings/media/types";
import type { MeetingSessionAccessibility } from "@/components/meetings/room/meeting-accessibility";
import type { MeetingControlsProps } from "@/components/meetings/room/meeting-room-view";
import type { MeetingScreenShareView } from "@/components/meetings/room/meeting-screen-shares";
import type { MeetingParticipantView } from "@/components/meetings/room/meeting-stage";
import type { MeetingSoundController } from "@/components/meetings/sounds";

export interface MeetingSessionContextValue {
  title: string;
  accessibility: MeetingSessionAccessibility;
  connection: MeetingActiveConnectionState;
  error?: string | null;
  retryMedia?: boolean;
  onRetry: () => void;
  controls: MeetingControlsProps;
  participants: MeetingParticipantView[];
  screenShares?: MeetingScreenShareView[];
  onVisibleParticipantsChange?: (qualities: Record<string, CameraQuality>) => void;
  onVisibleSharesChange?: (ids: string[] | undefined) => void;
  onStageVisibleChange?: (visible: boolean) => void;
  sounds?: MeetingSoundController;
}

const MeetingSessionContext = createContext<MeetingSessionContextValue | null>(null);
export const MeetingSessionProvider = MeetingSessionContext.Provider;

export function useMeetingSession(): MeetingSessionContextValue {
  const session = useContext(MeetingSessionContext);
  if (!session) throw new Error("useMeetingSession must be used inside MeetingSessionProvider");
  return session;
}

export function useOptionalMeetingSession(): MeetingSessionContextValue | null {
  return useContext(MeetingSessionContext);
}
