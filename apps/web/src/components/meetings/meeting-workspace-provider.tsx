import { useEffect, useState, type ReactNode } from "react";

import { MeetingWorkspaceContext } from "@/components/meetings/meeting-context";
import { sameMeetingScope } from "@/components/meetings/meeting-scope";
import { createMeetingSoundController } from "@/components/meetings/sounds";
import { useDisposeOnUnmount } from "@/hooks/use-dispose-on-unmount";
import { useMediaDevicePreferences } from "@/lib/device-preferences/media";
import type { Conversation } from "@/lib/messaging/conversations";

type Selection = {
  organizationId: string;
  conversation: Conversation;
  threadId?: string;
  callId?: string;
};

export function MeetingWorkspaceProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [sounds] = useState(createMeetingSoundController);
  const preferences = useMediaDevicePreferences(userId);
  useEffect(() => {
    void sounds.setOutputDevice(preferences.speakerId);
  }, [preferences.speakerId, sounds]);
  useDisposeOnUnmount(sounds, (controller) => controller.dispose());
  return (
    <MeetingWorkspaceContext
      value={{
        userId,
        conversationId: selection?.conversation.id ?? null,
        selection,
        expanded,
        setExpanded,
        sounds,
        openMeeting: (organizationId, conversation, threadId, callId) => {
          // Keep a live call until the person explicitly leaves it.
          if (
            selection &&
            !sameMeetingScope(
              { ...selection, conversationId: selection.conversation.id },
              { organizationId, conversationId: conversation.id, threadId },
            )
          )
            return;
          setSelection((current) => current ?? { organizationId, conversation, threadId, callId });
          setExpanded(true);
          void sounds.activate();
        },
        closeMeeting: () => {
          sounds.stopAll();
          setSelection(null);
        },
      }}
    >
      {children}
    </MeetingWorkspaceContext>
  );
}
