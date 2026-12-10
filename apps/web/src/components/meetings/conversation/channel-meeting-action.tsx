import { useQuery } from "@tanstack/react-query";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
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
  const cannotStart = conversation.archived && !snapshot.data?.call && !sameScope;
  let label = snapshot.data?.call ? "Join call" : "Start call";
  if (cannotStart) label = "Channel archived";
  if (sameScope) label = "Return to call";
  if (unavailable) label = "Meetings are unavailable";
  if (otherMeeting) label = "Leave your current meeting before joining another";
  let tooltip =
    unavailable && !otherMeeting
      ? snapshot.data?.unavailableReason ||
        "Meetings are unavailable. Check your channel access and workspace connection."
      : null;
  tooltip ??= label;
  if (cannotStart && !unavailable && !otherMeeting)
    tooltip = "Restore the channel to start a new call. Existing calls can continue.";
  const trigger = (
    <span role="group" aria-label={threadHeader || threadId ? "Thread call" : "Conversation call"}>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={label}
        disabled={!!otherMeeting || !!unavailable || snapshot.isPending || cannotStart}
        onClick={() => meetings.openMeeting(organizationId, conversation, threadId, callId)}
      >
        <Video />
      </Button>
    </span>
  );
  return tooltip ? <ActionTooltip label={tooltip}>{trigger}</ActionTooltip> : trigger;
}
