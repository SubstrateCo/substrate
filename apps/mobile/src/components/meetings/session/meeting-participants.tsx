import { useRef, useState } from "react";
import { View } from "react-native";

import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { MeetingParticipantView } from "@/features/meetings/use-meeting-session";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { MicOff, UserMinus } from "lucide-react-native";

/**
 * The web participants panel, as a sheet: everyone in the call, and for the host, removing
 * someone and ending the meeting, each confirmed first. The sheet renders through a portal, so
 * its data arrives as props.
 */
export function MeetingParticipantsSheet({
  participants,
  canModerate,
  pending,
  error,
  onRemove,
  onEnd,
  onClose,
}: {
  participants: MeetingParticipantView[];
  canModerate: boolean;
  pending: boolean;
  error?: string | null;
  onRemove: (id: string) => void;
  onEnd: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const [confirming, setConfirming] = useState<
    { action: "remove"; participant: MeetingParticipantView } | { action: "end" } | null
  >(null);
  const removing = confirming?.action === "remove" ? confirming.participant : null;
  return (
    <>
      <BottomSheet ref={sheet} onClose={onClose}>
        <BottomSheetHeader>
          <BottomSheetTitle>{`Participants (${participants.length})`}</BottomSheetTitle>
        </BottomSheetHeader>
        <BottomSheetScrollView
          className="shrink"
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}
        >
          <View accessibilityLabel="Participants">
            {participants.map((participant) => (
              <View
                key={participant.id}
                className="min-h-12 flex-row items-center gap-3 px-2 py-1.5"
              >
                <PersonAvatar name={participant.name} image={participant.image} size="md" />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-medium" numberOfLines={1}>
                    {participant.name}
                    {participant.local ? " (you)" : ""}
                  </Text>
                  {participant.host || participant.organizationName ? (
                    <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                      {[participant.host ? "Host" : undefined, participant.organizationName]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}
                </View>
                {participant.microphoneEnabled === false ? (
                  <Icon
                    as={MicOff}
                    className="size-3.5 text-muted-foreground"
                    accessibilityLabel="Microphone muted"
                  />
                ) : null}
                {canModerate && !participant.local ? (
                  <Button
                    variant="destructive-ghost"
                    size="icon"
                    accessibilityLabel={`Remove ${participant.name}`}
                    disabled={pending}
                    onPress={() => setConfirming({ action: "remove", participant })}
                  >
                    <Icon as={UserMinus} />
                  </Button>
                ) : null}
              </View>
            ))}
          </View>
          {canModerate ? (
            <View className="mt-2 border-t border-border pt-3">
              <Button
                variant="destructive-ghost"
                className="self-start"
                disabled={pending}
                onPress={() => setConfirming({ action: "end" })}
              >
                <Text>End meeting for everyone</Text>
              </Button>
            </View>
          ) : null}
        </BottomSheetScrollView>
      </BottomSheet>
      {removing && participants.some((participant) => participant.id === removing.id) ? (
        <ConfirmSheet
          destructive
          title={`Remove ${removing.name}?`}
          description="This removes them from the current meeting, not from the channel."
          confirmLabel="Remove participant"
          pending={pending}
          error={error ? new Error(error) : undefined}
          onConfirm={() => onRemove(removing.id)}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
      {confirming?.action === "end" ? (
        <ConfirmSheet
          destructive
          title="End meeting for everyone?"
          description="Everyone will be disconnected. Channel messages will remain available."
          confirmLabel="End meeting"
          pending={pending}
          error={error ? new Error(error) : undefined}
          onConfirm={onEnd}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
    </>
  );
}
