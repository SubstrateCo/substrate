import { View } from "react-native";

import { useMeetingView } from "./call-context";
import { useEnterMotion } from "@/components/motion";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { Mic, MicOff, Video } from "lucide-react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Shows that a call runs while its screen is not in front, as a phone's in-call bar does. It
 * takes the status bar's place, so screens below it lose their top inset. A tap returns to the
 * call.
 */
export function MeetingCallBar({ onReturn }: { onReturn: () => void }) {
  const view = useMeetingView();
  const insets = useSafeAreaInsets();
  const entering = useEnterMotion("fade");
  let status = "Starting call";
  if (view?.phase === "joined")
    status = `${view.participants.length} in meeting${view.title ? ` · ${view.title}` : ""}`;
  if (view?.phase === "ended") status = view.removed ? "You were removed" : "Call ended";
  return (
    <Animated.View entering={entering}>
      <Pressable
        pressScale={false}
        accessibilityRole="button"
        accessibilityLabel={`Return to call. ${status}`}
        onPress={onReturn}
        className="bg-primary active:bg-primary/90"
        style={{ paddingTop: insets.top }}
        testID="meeting-call-bar"
      >
        <View className="h-9 flex-row items-center gap-2 px-4">
          <Icon as={Video} className="size-4 text-primary-foreground" />
          <Text className="text-sm font-medium text-primary-foreground">Return to call</Text>
          <Text className="min-w-0 flex-1 text-xs text-primary-foreground/80" numberOfLines={1}>
            {status}
          </Text>
          {view?.phase === "joined" ? (
            <Icon
              as={view.microphoneEnabled ? Mic : MicOff}
              className="size-4 text-primary-foreground"
              accessibilityLabel={view.microphoneEnabled ? "Microphone on" : "Microphone muted"}
            />
          ) : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}
