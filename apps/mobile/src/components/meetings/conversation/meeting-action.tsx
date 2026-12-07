import { sameMeetingScope, threadMeetingTarget } from "@substrate/contracts/meetings/scope";

import { useQuery } from "@tanstack/react-query";

import { useActiveCall, useMeetingCalls } from "../call-context";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { meetingOptions } from "@/features/meetings/queries";
import { useMessagingScope } from "@/features/messaging/scope";
import type { Conversation, Message } from "@/features/messaging/types";
import { useRealtimeLive } from "@/features/presence/use-presence";
import { Video } from "lucide-react-native";

/** Calls happen in joined channels, direct messages and group messages. */
export function canCall(conversation: Pick<Conversation, "joined" | "kind">) {
  return conversation.joined && ["channel", "dm", "group"].includes(conversation.kind);
}

/**
 * Starts, joins or returns to the call of a conversation, or of a thread when `threadRoot` is
 * given, as the web header's call button does. While another call runs, it says so and stays off.
 */
export function MeetingAction({
  organizationId,
  conversation,
  threadRoot,
}: {
  organizationId: string;
  conversation: Conversation;
  threadRoot?: Pick<Message, "id" | "meeting">;
}) {
  const { threadId, callId } = threadRoot
    ? threadMeetingTarget(threadRoot)
    : { threadId: undefined, callId: undefined };
  const calls = useMeetingCalls();
  const active = useActiveCall();
  const scope = useMessagingScope(organizationId);
  const live = useRealtimeLive();
  const snapshot = useQuery(meetingOptions(scope, conversation.id, undefined, threadId, live));
  const target = { organizationId, conversationId: conversation.id, threadId };
  const sameScope = !!active && sameMeetingScope(active.scope, target);
  const otherMeeting = !!active && !sameScope;
  const unavailable = !!snapshot.error || snapshot.data?.availability === "unavailable";
  let label = snapshot.data?.call ? "Join call" : "Start call";
  if (sameScope) label = "Return to call";
  if (unavailable) label = "Meetings are unavailable";
  if (otherMeeting) label = "Leave your current meeting before joining another";
  const hint =
    unavailable && !otherMeeting
      ? snapshot.data?.unavailableReason ||
        "Meetings are unavailable. Check your channel access and workspace connection."
      : undefined;
  // The header has room for a short label; the full reason stays in the accessible name.
  let shortLabel = label;
  if (unavailable || otherMeeting) shortLabel = "Call";
  return (
    <Button
      variant="outline"
      size="sm"
      accessibilityLabel={label}
      accessibilityHint={hint}
      disabled={otherMeeting || unavailable || snapshot.isPending}
      onPress={() => calls.openMeeting(target, callId)}
      testID={threadRoot ? "thread-call-action" : "conversation-call-action"}
    >
      <Icon as={Video} />
      <Text>{shortLabel}</Text>
    </Button>
  );
}
