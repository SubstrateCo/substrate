import { useRouter } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";

import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import {
  MeetingWorkspaceContext,
  type MeetingSelection,
} from "@/components/meetings/meeting-context";
import { createMeetingSoundController } from "@/components/meetings/sounds";
import { useDisposeOnUnmount } from "@/hooks/use-dispose-on-unmount";
import { useMeetingRingPreferences } from "@/lib/device-preferences/meeting-ring";

export function MeetingWorkspaceProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<MeetingSelection | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [sounds] = useState(createMeetingSoundController);
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
        if (fromLocation && fromLocation.pathname !== toLocation.pathname) setExpanded(false);
      }),
    [router],
  );
  const preferences = useMeetingRingPreferences(userId);
  useEffect(() => {
    void sounds.setOutputDevice(preferences.speakerId);
  }, [preferences.speakerId, sounds]);
  useEffect(() => {
    sounds.setRingVolume(preferences.volume);
  }, [preferences.volume, sounds]);
  useDisposeOnUnmount(sounds, (controller) => controller.dispose());
  return (
    <MeetingWorkspaceContext
      value={{
        userId,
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
