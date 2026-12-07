import { pendingMeetingRings } from "@substrate/contracts/meetings/ring-clock";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useMutation, useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cancelMeetingRing, createMeetingRing } from "@/features/meetings/api";
import { randomUUID } from "@/features/meetings/native/polyfills";
import { meetingRingListOptions } from "@/features/meetings/queries";
import { useExpiryNow } from "@/features/meetings/use-expiry-now";
import { useConversationMembers } from "@/features/messaging/queries/conversations/use-conversations";
import { useMessagingScope } from "@/features/messaging/scope";
import type { Conversation } from "@/features/messaging/types";
import { useRealtimeLive } from "@/features/presence/use-presence";
import { captureToast } from "@/lib/toast";
import { PhoneOutgoing } from "lucide-react-native";

/**
 * Rings channel members who are not in the call, or cancels the ringing, from the call's status
 * row. It lists nobody by name: the count is enough, and the row stays one line.
 */
export function MeetingCallingMembers({
  organizationId,
  conversation,
  callId,
  participantId,
  presentActorIds,
}: {
  organizationId: string;
  conversation: Conversation;
  callId: string;
  participantId: string;
  presentActorIds: string[];
}) {
  const scope = useMessagingScope(organizationId);
  const live = useRealtimeLive();
  const rings = useQuery(meetingRingListOptions(scope, conversation.id, callId, live));
  const now = useExpiryNow(rings.data?.rings.map((ring) => ring.expiresAt) ?? []);
  const pending = pendingMeetingRings(rings.data?.rings ?? [], now);
  const members = useConversationMembers(scope.organizationId, conversation) ?? [];
  const targets = members.filter(
    (member) => member.type === "human" && !presentActorIds.includes(member.actorId),
  );
  const call = useMutation({
    mutationFn: async (requests: { targetActorId: string; requestId: string }[]) => {
      const results = await Promise.allSettled(
        requests.map((request) =>
          createMeetingRing({
            organizationId: scope.organizationId,
            conversationId: conversation.id,
            callId,
            participantId,
            ...request,
          }),
        ),
      );
      if (results.length && results.every((result) => result.status === "rejected"))
        throw new Error("No eligible channel members could be called.");
    },
    onError: (error) =>
      captureToast().error(actionErrorMessage(error, "Couldn’t update the call.")),
    onSettled: () => void rings.refetch(),
  });
  const cancel = useMutation({
    mutationFn: () =>
      Promise.all(
        pending.map((ring) =>
          cancelMeetingRing({ organizationId: scope.organizationId, ringId: ring.id }),
        ),
      ),
    onSuccess: () => void rings.refetch(),
    onError: (error) =>
      captureToast().error(actionErrorMessage(error, "Couldn’t update the call.")),
  });
  if (!targets.length && !pending.length) return null;
  return pending.length ? (
    <Button
      variant="outline"
      size="sm"
      accessibilityLabel={`Cancel ringing. Calling ${pending.length} ${pending.length === 1 ? "channel member" : "channel members"}`}
      disabled={cancel.isPending}
      onPress={() => cancel.mutate()}
    >
      <Text>Cancel ringing</Text>
    </Button>
  ) : (
    <Button
      variant="outline"
      size="sm"
      disabled={call.isPending}
      onPress={() =>
        call.mutate(
          targets.map((member) => ({ targetActorId: member.actorId, requestId: randomUUID() })),
        )
      }
    >
      <Icon as={PhoneOutgoing} />
      <Text>Call channel members</Text>
    </Button>
  );
}
