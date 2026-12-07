import { View } from "react-native";

import { useEnterMotion } from "@/components/motion";
import { Text } from "@/components/ui/text";
import { useReconnecting } from "@/features/presence/use-presence";
import Animated, { FadeOut } from "react-native-reanimated";

/**
 * Says that live updates dropped and the app is reconnecting, as the web workspace does. It
 * floats over the edge of its parent, `top` or `bottom`, and leaves once the connection is back.
 * Place it where it covers content, not controls: the web shows it at the bottom of the app.
 */
export function ReconnectingNotice({ edge = "bottom" }: { edge?: "top" | "bottom" }) {
  const reconnecting = useReconnecting();
  const entering = useEnterMotion("fade");
  if (!reconnecting) return null;
  return (
    <Animated.View
      entering={entering}
      exiting={FadeOut.duration(150)}
      pointerEvents="none"
      style={{
        position: "absolute",
        [edge]: 8,
        left: 0,
        right: 0,
        alignItems: "center",
        zIndex: 10,
      }}
    >
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="rounded-lg border border-border bg-popover px-3 py-2 shadow-sm"
      >
        <Text className="text-sm text-popover-foreground">Reconnecting to live updates</Text>
      </View>
    </Animated.View>
  );
}
