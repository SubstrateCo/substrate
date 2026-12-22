import { meetingWindowPath } from "@substrate/contracts/desktop/links";
import type { MeetingDurationMinutes } from "@substrate/contracts/meetings";

import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { MeetingNativeShare } from "@/components/meetings/meeting-native-share";
import { MeetingSession } from "@/components/meetings/session/meeting-session";
import { useMeetingSounds } from "@/components/meetings/sounds";
import {
  meetingWindowHeartbeatMs,
  openMeetingWindowChannel,
} from "@/components/meetings/window/meeting-window-channel";
import { Button } from "@/components/ui/button";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { VideoOff } from "lucide-react";

const closeWindow = () => window.close();

/** Owns one meeting window: preview, media, chat, departure, and workspace window sync. */
export function MeetingWindow({
  userId,
  organizationId,
  conversationId,
  threadId,
  callId,
  ringId,
  durationMinutes,
}: {
  userId: string;
  organizationId: string;
  conversationId: string;
  threadId?: string;
  callId?: string;
  ringId?: string;
  durationMinutes?: MeetingDurationMinutes;
}) {
  const router = useRouter();
  const navigate = useNavigate({ from: "/meeting" });
  const [ended, setEnded] = useState(false);
  const conversations = useQuery({
    ...conversationsQueryOptions(organizationId, conversationId),
    enabled: !ended,
    subscribed: !ended,
  });
  const found = conversations.data?.find((item) => item.id === conversationId);
  const [conversation, setConversation] = useState(found);
  if (found && found !== conversation) setConversation(found);
  const sounds = useMeetingSounds(userId);
  const [windowId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    const scope = { organizationId, conversationId, threadId };
    const announce = () =>
      channel.post(ended ? { type: "ended", windowId } : { type: "active", scope, windowId });
    const channel = openMeetingWindowChannel((msg) => msg.type === "query" && announce());
    announce();
    const alive = setInterval(announce, meetingWindowHeartbeatMs);
    const closed = () => channel.post({ type: "closed", windowId });
    window.addEventListener("pagehide", closed);
    const unblock = router.history.block({
      blockerFn: ({ nextLocation }) => {
        if (nextLocation.pathname === meetingWindowPath) return false;
        channel.post({ type: "navigate", href: nextLocation.href });
        return true;
      },
      enableBeforeUnload: false,
    });
    return () => {
      clearInterval(alive);
      unblock();
      window.removeEventListener("pagehide", closed);
      channel.close();
    };
  }, [conversationId, ended, organizationId, router, threadId, windowId]);

  let content;
  if (conversation) {
    content = (
      <MeetingSession
        userId={userId}
        sounds={sounds}
        organizationId={organizationId}
        conversation={conversation}
        threadId={threadId}
        callId={callId}
        ringId={ringId}
        durationMinutes={durationMinutes}
        onClose={closeWindow}
        onEnded={() => setEnded(true)}
        onJoinSuccess={() => {
          if (ringId)
            void navigate({
              search: (prev) => ({ ...prev, ringId: undefined }),
              replace: true,
            });
        }}
      />
    );
  } else if (conversations.isPending) content = <LoadingState label="Loading meeting" />;
  else if (conversations.error)
    content = (
      <ErrorState title="Couldn’t load this meeting" onRetry={() => void conversations.refetch()} />
    );
  else
    content = (
      <ContentNotice
        icon={VideoOff}
        title="This meeting is unavailable"
        description="Check your channel access."
        action={
          <Button variant="outline" onClick={closeWindow}>
            Close window
          </Button>
        }
      />
    );
  return (
    <main className="flex h-(--app-height) min-h-0 min-w-0 flex-col overflow-hidden bg-surface">
      <MeetingNativeShare active={!ended} />
      {content}
    </main>
  );
}
