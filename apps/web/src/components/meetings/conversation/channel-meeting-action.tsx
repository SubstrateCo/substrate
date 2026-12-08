import { useQuery } from "@tanstack/react-query";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { Conversation } from "@/lib/messaging/conversations";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Video } from "lucide-react";

export function ChannelMeetingAction({
  organizationId,
  conversation,
  threadId,
  callId,
  threadHeader = false,
}: {
  organizationId: string;
  conversation: Conversation;
  threadId?: string;
  callId?: string;
  threadHeader?: boolean;
}) {
  const meetings = useMeetingWorkspace();
  const live = useRealtimeLive(organizationId);
  const wide = useMediaQuery("(min-width: 768px)");
  const snapshot = useQuery(
    meetingQueryOptions(organizationId, conversation.id, undefined, threadId, live),
  );
  if (!meetings) return null;
  const selected = meetings.selection;
  const sameScope =
    selected &&
    sameMeetingScope(selected, { organizationId, conversationId: conversation.id, threadId });
  const otherMeeting = selected && !sameScope;
  const unavailable = snapshot.error || snapshot.data?.availability === "unavailable";
  let label = snapshot.data?.call ? "Join call" : "Start call";
  if (sameScope) label = "Return to call";
  if (unavailable) label = "Meetings are unavailable";
  if (otherMeeting) label = "Leave your current meeting before joining another";
  let tooltip =
    unavailable && !otherMeeting
      ? snapshot.data?.unavailableReason ||
        "Meetings are unavailable. Check your channel access and workspace connection."
      : null;
  // Below md the pane headers show the button as an icon, so the name keeps the room.
  if (!wide) tooltip ??= label;
  const trigger = (
    <span role="group" aria-label={threadHeader || threadId ? "Thread call" : "Conversation call"}>
      <Button
        variant="outline"
        size={wide ? "sm" : "icon-sm"}
        aria-label={label}
        disabled={!!otherMeeting || !!unavailable || snapshot.isPending}
        onClick={() => meetings.openMeeting(organizationId, conversation, threadId, callId)}
      >
        <Video />
        {wide && label}
      </Button>
    </span>
  );
  return tooltip ? <ActionTooltip label={tooltip}>{trigger}</ActionTooltip> : trigger;
}
