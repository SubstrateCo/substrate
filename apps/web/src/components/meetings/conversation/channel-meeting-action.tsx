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

const timedDurations = [5, 10, 15, 30, 60] as const;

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
    !!selected &&
    sameMeetingScope(selected, { organizationId, conversationId: conversation.id, threadId });
  const otherMeeting = !!selected && !sameScope;
  const unavailable = Boolean(snapshot.error || snapshot.data?.availability === "unavailable");
  const canStart = !snapshot.data?.call && !sameScope;
  const cannotStart = conversation.archived && canStart;
  let label = snapshot.data?.call ? "Join call" : "Start video call";
  let tooltip: string | undefined;
  if (otherMeeting) label = "Leave your current meeting before joining another";
  else if (unavailable) {
    label = "Meetings are unavailable";
    tooltip =
      snapshot.data?.unavailableReason ||
      "Meetings are unavailable. Check your channel access and workspace connection.";
  } else if (sameScope) label = "Return to call";
  else if (cannotStart) {
    label = "Channel archived";
    tooltip = "Restore the channel to start a new call. Existing calls can continue.";
  }
  const blocked = otherMeeting || unavailable || cannotStart;
  const disabled = blocked || snapshot.isPending;
  return (
    <ButtonGroup aria-label={threadHeader || threadId ? "Thread call" : "Conversation call"}>
      <ActionTooltip label={tooltip ?? label}>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={() => meetings.openMeeting(organizationId, conversation, threadId, callId)}
        >
          <Video />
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
            {timedDurations.map((minutes) => (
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
