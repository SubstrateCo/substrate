import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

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

function callAction(
  snapshot: UseQueryResult<MeetingSnapshot>,
  sameScope: boolean,
  otherMeeting: boolean,
  archived: Conversation["archived"],
) {
  if (otherMeeting)
    return { label: "Leave your current meeting before joining another", blocked: true };
  if (snapshot.error || snapshot.data?.availability === "unavailable")
    return {
      label: "Meetings are unavailable",
      tooltip:
        snapshot.data?.unavailableReason ||
        "Meetings are unavailable. Check your channel access and workspace connection.",
      blocked: true,
    };
  if (sameScope) return { label: "Return to call", blocked: false };
  if (snapshot.data?.call) return { label: "Join call", blocked: false };
  if (archived)
    return {
      label: "Channel archived",
      tooltip: "Restore the channel to start a new call. Existing calls can continue.",
      blocked: true,
    };
  return { label: "Start video call", blocked: false };
}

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
  const canStart = !snapshot.data?.call && !sameScope;
  const otherMeeting = !!selected && !sameScope;
  const { label, tooltip, blocked } = callAction(
    snapshot,
    sameScope,
    otherMeeting,
    conversation.archived,
  );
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
