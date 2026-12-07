import type { MeetingRing } from "@substrate/contracts/meeting-rings";
import { pendingMeetingRings } from "@substrate/contracts/meetings/ring-clock";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useMutation, useQuery } from "@tanstack/react-query";

import { useEffect } from "react";
import { View } from "react-native";

import { useActiveCall, useMeetingCalls } from "../call-context";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { useEnterMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { respondMeetingRing } from "@/features/meetings/api";
import { callAudio } from "@/features/meetings/native/call-audio";
import { meetingRingInboxOptions } from "@/features/meetings/queries";
import { useExpiryNow } from "@/features/meetings/use-expiry-now";
import { useConversation } from "@/features/messaging/queries/conversations/use-conversations";
import { useRealtimeLive } from "@/features/presence/use-presence";
import { useWorkspace } from "@/features/workspace/context";
import { captureToast } from "@/lib/toast";
import { PhoneIncoming } from "lucide-react-native";
import Animated, { FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

function PendingMeetingRing({ ring, onResponded }: { ring: MeetingRing; onResponded: () => void }) {
  const { organizationId } = useWorkspace();
  const { openMeeting } = useMeetingCalls();
  const active = useActiveCall();
  const insets = useSafeAreaInsets();
  const entering = useEnterMotion("rise");
  const { conversation } = useConversation(organizationId, ring.conversationId);
  const respond = useMutation({
    mutationFn: (response: "accepted" | "declined") =>
      respondMeetingRing({ organizationId, ringId: ring.id, response }),
    onSuccess: (_result, response) => {
      callAudio.stopRingtone();
      onResponded();
      if (response === "accepted")
        openMeeting(
          { organizationId, conversationId: ring.conversationId, threadId: ring.threadId },
          ring.callId,
        );
    },
    onError: (error) =>
      captureToast().error(actionErrorMessage(error, "Couldn’t answer this call.")),
  });
  return (
    <Animated.View
      entering={entering}
      exiting={FadeOut.duration(150)}
      style={{ position: "absolute", top: insets.top + 8, left: 12, right: 12, zIndex: 20 }}
    >
      <View
        accessibilityLabel="Incoming meeting call"
        accessibilityLiveRegion="assertive"
        className="flex-row flex-wrap items-center gap-3 rounded-lg border border-border bg-popover px-4 py-3 shadow-sm"
      >
        <PersonAvatar name={ring.callerDisplayName} size="md" />
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-2">
            <Icon as={PhoneIncoming} className="size-4 text-primary" />
            <Text className="min-w-0 flex-1 text-sm font-medium" numberOfLines={1}>
              {`${ring.callerDisplayName} is calling`}
            </Text>
          </View>
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {`${conversation ? conversationName(conversation) : "Private channel"} · Private channel meeting`}
          </Text>
        </View>
        <View className="flex-row gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={respond.isPending}
            onPress={() => respond.mutate("declined")}
          >
            <Text>Decline</Text>
          </Button>
          <Button
            size="sm"
            disabled={respond.isPending || !!active}
            onPress={() => respond.mutate("accepted")}
          >
            <Text>Review and join</Text>
          </Button>
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * Rings for this person while the app is open: the newest pending ring shows over every screen,
 * with the phone's ringtone, until it is answered, declined, cancelled or expires.
 */
export function MeetingRingInbox() {
  const workspace = useWorkspace();
  const live = useRealtimeLive();
  const inbox = useQuery(
    meetingRingInboxOptions(
      { userId: workspace.userId, organizationId: workspace.organizationId },
      live,
    ),
  );
  const rings = inbox.error ? [] : (inbox.data?.rings ?? []);
  const now = useExpiryNow(rings.map((ring) => ring.expiresAt));
  const ring = pendingMeetingRings(rings, now).at(0);
  const ringId = ring?.id;
  useEffect(() => {
    if (!ringId) return;
    haptic("warning");
    callAudio.startRingtone();
    return () => callAudio.stopRingtone();
  }, [ringId]);
  if (!ring) return null;
  return <PendingMeetingRing key={ring.id} ring={ring} onResponded={() => void inbox.refetch()} />;
}
