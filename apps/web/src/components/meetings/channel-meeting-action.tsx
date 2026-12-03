import { useQuery } from "@tanstack/react-query";

import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import type { Conversation } from "@/lib/messaging/conversations";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { Video } from "lucide-react";

export function ChannelMeetingAction({
  organizationId,
  conversation,
}: {
  organizationId: string;
  conversation: Conversation;
}) {
  const meetings = useMeetingWorkspace();
  const snapshot = useQuery(meetingQueryOptions(organizationId, conversation.id));
  if (!meetings) return null;
  const otherMeeting = meetings.conversationId && meetings.conversationId !== conversation.id;
  const unavailable = snapshot.error || snapshot.data?.availability === "unavailable";
  let label = snapshot.data?.call ? "Join meeting" : "Start meeting";
  if (meetings.conversationId === conversation.id) label = "Return to meeting";
  if (unavailable) label = "Meetings are unavailable";
  if (otherMeeting) label = "Leave your current meeting before joining another";
  let tooltip = label;
  if (unavailable && !otherMeeting)
    tooltip =
      snapshot.data?.unavailableReason ||
      "Meetings are unavailable. Check your channel access and workspace connection.";
  return (
    <ActionTooltip label={tooltip}>
      <span>
        <Button
          variant="outline"
          size="sm"
          aria-label={label}
          disabled={!!otherMeeting || !!unavailable || snapshot.isPending}
          onClick={() => meetings.openMeeting(organizationId, conversation)}
        >
          <Video />
          {label}
        </Button>
      </span>
    </ActionTooltip>
  );
}
