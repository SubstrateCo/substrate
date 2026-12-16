import { createContext, useContext } from "react";

import type { MeetingSoundController } from "@/components/meetings/sounds";
import type { Conversation } from "@/lib/messaging/conversations";
import type { MessageLocation } from "@/queries/messaging/messages/new-messages";

export type MeetingWorkspaceContextValue = {
  userId: string;
  /** Opens the meeting window, or focuses it when it already shows this meeting. */
  openMeeting: (
    organizationId: string,
    conversation: Conversation,
    threadId?: string,
    callId?: string,
    durationMinutes?: MeetingDurationMinutes,
    ringId?: string,
  ) => void;
  /** The meeting open in the meeting window, as the workspace window sees it. */
  selection: MessageLocation | null;
  sounds: MeetingSoundController;
};

export const MeetingWorkspaceContext = createContext<MeetingWorkspaceContextValue | null>(null);

export function useMeetingWorkspace() {
  return useContext(MeetingWorkspaceContext);
}
import type { MeetingDurationMinutes } from "@substrate/contracts/meetings";
