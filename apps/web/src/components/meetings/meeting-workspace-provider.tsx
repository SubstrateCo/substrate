import { meetingWindowName } from "@substrate/contracts/desktop/links";

import { useRouter } from "@tanstack/react-router";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { logMeeting } from "@/components/meetings/diagnostics";
import { MeetingWorkspaceContext } from "@/components/meetings/meeting-context";
import { useMeetingSounds } from "@/components/meetings/sounds";
import {
  meetingWindowStaleMs,
  meetingWindowURL,
  meetingWindowWatchMs,
  openMeetingWindow,
  openMeetingWindowChannel,
} from "@/components/meetings/window/meeting-window-channel";
import { MeetingOrganizationContext } from "@/lib/meetings/meeting-organization-context";
import type { MessageLocation } from "@/queries/messaging/messages/new-messages";
import { toast } from "sonner";

export function MeetingWorkspaceProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<MessageLocation | null>(null);
  const meetingWindow = useRef<Window | null>(null);
  const lastAnnounced = useRef(0);
  const activeWindowId = useRef<string | null>(null);
  const closeWatched = useRef<() => void>(undefined);
  const sounds = useMeetingSounds(userId);
  const router = useRouter();
  useEffect(() => {
    const closed = () => {
      meetingWindow.current = null;
      activeWindowId.current = null;
      lastAnnounced.current = 0;
      setSelection(null);
      sounds.stopAll();
    };
    const channel = openMeetingWindowChannel((message) => {
      if (message.type === "active") {
        activeWindowId.current = message.windowId;
        lastAnnounced.current = Date.now();
        setSelection((current) =>
          current && sameMeetingScope(current, message.scope) ? current : message.scope,
        );
      } else if (message.type === "ended" && message.windowId === activeWindowId.current) {
        setSelection(null);
      } else if (message.type === "closed" && message.windowId === activeWindowId.current) {
        closed();
      } else if (
        message.type === "navigate" &&
        message.href.startsWith("/") &&
        !message.href.startsWith("//")
      ) {
        void router.navigate({ href: message.href });
        window.focus();
      }
    });
    channel.post({ type: "query" });
    closeWatched.current = closed;
    return () => {
      closeWatched.current = undefined;
      channel.close();
    };
  }, [router, sounds]);
  const open = selection !== null;
  useEffect(() => {
    if (!open) return;
    const watch = setInterval(() => {
      const opened = meetingWindow.current;
      const silent =
        lastAnnounced.current > 0 && Date.now() - lastAnnounced.current > meetingWindowStaleMs;
      if (opened ? opened.closed : silent) closeWatched.current?.();
    }, meetingWindowWatchMs);
    return () => clearInterval(watch);
  }, [open]);
  return (
    <MeetingWorkspaceContext
      value={{
        userId,
        selection,
        sounds,
        openMeeting(organizationId, conversation, threadId, callId, durationMinutes, ringId) {
          const scope = { organizationId, conversationId: conversation.id, threadId };
          const currentSelection = meetingWindow.current?.closed ? null : selection;
          logMeeting("window-open-requested", {
            callId,
            ringId,
            hasSelection: !!currentSelection,
            windowClosed: meetingWindow.current?.closed,
            matchingScope: !!currentSelection && sameMeetingScope(currentSelection, scope),
          });
          if (currentSelection && !sameMeetingScope(currentSelection, scope)) return;
          if (currentSelection) {
            logMeeting("window-focus-requested", { callId, ringId });
            (meetingWindow.current ?? window.open("", meetingWindowName))?.focus();
            return;
          }
          const opened = openMeetingWindow(
            meetingWindowURL({ ...scope, callId, durationMinutes, ringId }),
          );
          if (!opened) {
            logMeeting("window-open-blocked", { callId, ringId });
            toast.error("Couldn’t open the meeting window. Allow pop-up windows and try again.");
            return;
          }
          meetingWindow.current = opened;
          logMeeting("window-opened", { callId, ringId });
          activeWindowId.current = null;
          setSelection(scope);
        },
      }}
    >
      <MeetingOrganizationContext value={selection?.organizationId}>
        {children}
      </MeetingOrganizationContext>
    </MeetingWorkspaceContext>
  );
}
