import { formatDuration } from "@substrate/contracts/agent-work/presentation/time";

import { useRef, useState } from "react";
import { View } from "react-native";

import {
  BottomSheet,
  BottomSheetDescription,
  BottomSheetHeader,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { Message } from "@/features/messaging/types";
import { Video } from "lucide-react-native";

/**
 * A call's message: whether it runs or ended, and who took part. Calls open only on the desktop
 * and web apps for now, so Join call explains that instead of joining.
 */
export function CallMessage({ meeting }: { meeting: NonNullable<Message["meeting"]> }) {
  const [explaining, setExplaining] = useState(false);
  const participants = `${meeting.participantCount} ${meeting.participantCount === 1 ? "participant" : "participants"}`;
  const duration = meeting.endedAt
    ? ` · ${formatDuration(Date.parse(meeting.endedAt) - Date.parse(meeting.startedAt))}`
    : "";
  return (
    <View
      accessibilityLabel="Call"
      className="flex-row flex-wrap items-center gap-x-4 gap-y-2 py-0.5"
    >
      <View className="min-w-0 flex-row items-start gap-2">
        <Icon as={Video} className="mt-0.5 size-4 text-muted-foreground" />
        <View className="min-w-0">
          <Text className="text-sm font-medium">
            {meeting.endedAt ? "Call ended" : "Call in progress"}
          </Text>
          <Text className="text-xs text-muted-foreground">{`${participants}${duration}`}</Text>
        </View>
      </View>
      {meeting.endedAt ? null : (
        <Button size="sm" variant="outline" onPress={() => setExplaining(true)}>
          <Text>Join call</Text>
        </Button>
      )}
      {explaining ? <CallsUnavailable onClose={() => setExplaining(false)} /> : null}
    </View>
  );
}

const unavailableTitle = "Calls are not available in the mobile app yet";
const unavailableDescription =
  "Join this call from Substrate on your computer or in a web browser.";

function CallsUnavailable({ onClose }: { onClose: () => void }) {
  const sheet = useRef<BottomSheetHandle>(null);
  return (
    <BottomSheet ref={sheet} onClose={onClose}>
      <BottomSheetHeader>
        <BottomSheetTitle>{unavailableTitle}</BottomSheetTitle>
        <BottomSheetDescription>{unavailableDescription}</BottomSheetDescription>
      </BottomSheetHeader>
      <View className="px-5 pb-3">
        <Button variant="outline" onPress={() => sheet.current?.close()}>
          <Text>OK</Text>
        </Button>
      </View>
    </BottomSheet>
  );
}
