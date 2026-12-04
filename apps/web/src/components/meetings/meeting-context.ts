import { createContext, useContext } from "react";

import type { MeetingSoundController } from "@/components/meetings/sounds";
import type { Conversation } from "@/lib/messaging/conversations";

export type MeetingSelection = {
  organizationId: string;
  conversation: Conversation;
  threadId?: string;
  callId?: string;
};

export type MeetingWorkspaceContextValue = {
  userId: string;
  openMeeting: (
    organizationId: string,
    conversation: Conversation,
    threadId?: string,
    callId?: string,
  ) => void;
  selection: MeetingSelection | null;
  closeMeeting: () => void;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
  sounds: MeetingSoundController;
};

export const MeetingWorkspaceContext = createContext<MeetingWorkspaceContextValue | null>(null);

export function useMeetingWorkspace() {
  return useContext(MeetingWorkspaceContext);
}
