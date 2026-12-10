import { useQuery } from "@tanstack/react-query";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Conversation } from "@/lib/messaging/conversations";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { ChevronDown, Video } from "lucide-react";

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
  let label = snapshot.data?.call ? "Join call" : "Start video call";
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
  const disabled = !!otherMeeting || !!unavailable || snapshot.isPending || cannotStart;
  const canStart = !snapshot.data?.call && !sameScope;
  return (
    <ButtonGroup aria-label={threadHeader || threadId ? "Thread call" : "Conversation call"}>
      <ActionTooltip label={tooltip}>
        <Button
          variant="outline"
          size={canStart ? "sm" : "icon-sm"}
          aria-label={label}
          disabled={disabled}
          onClick={() => meetings.openMeeting(organizationId, conversation, threadId, callId)}
        >
          <Video />
          {canStart && "Start video call"}
        </Button>
      </ActionTooltip>
      {canStart && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Start a timed call"
              disabled={disabled}
            >
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Start a call for</DropdownMenuLabel>
            {([5, 10, 15, 30, 60] as const).map((minutes) => (
              <DropdownMenuItem
                key={minutes}
                onSelect={() =>
                  meetings.openMeeting(organizationId, conversation, threadId, callId, minutes)
                }
              >
                {minutes === 60 ? "1 hour" : `${minutes} minutes`}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </ButtonGroup>
  );
}
