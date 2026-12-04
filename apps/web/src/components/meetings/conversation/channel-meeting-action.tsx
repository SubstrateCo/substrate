import { useQuery } from "@tanstack/react-query";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import type { Conversation } from "@/lib/messaging/conversations";
import { meetingQueryOptions } from "@/queries/meetings/options";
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
  const snapshot = useQuery(
    meetingQueryOptions(organizationId, conversation.id, undefined, threadId),
  );
  if (!meetings) return null;
  const selected = meetings.selection;
  const sameScope =
    selected &&
    sameMeetingScope(
      { ...selected, conversationId: selected.conversation.id },
      { organizationId, conversationId: conversation.id, threadId },
    );
  const otherMeeting = selected && !sameScope;
  const unavailable = snapshot.error || snapshot.data?.availability === "unavailable";
  let label = snapshot.data?.call ? "Join call" : "Start call";
  if (sameScope) label = "Return to call";
  if (unavailable) label = "Meetings are unavailable";
  if (otherMeeting) label = "Leave your current meeting before joining another";
  let tooltip = label;
  if (unavailable && !otherMeeting)
    tooltip =
      snapshot.data?.unavailableReason ||
      "Meetings are unavailable. Check your channel access and workspace connection.";
  return (
    <ActionTooltip label={tooltip}>
      <span
        role="group"
        aria-label={threadHeader || threadId ? "Thread call" : "Conversation call"}
      >
        <Button
          variant="outline"
          size="sm"
          aria-label={label}
          disabled={!!otherMeeting || !!unavailable || snapshot.isPending}
          onClick={() => meetings.openMeeting(organizationId, conversation, threadId, callId)}
        >
          <Video />
          {label}
        </Button>
      </span>
    </ActionTooltip>
  );
}
