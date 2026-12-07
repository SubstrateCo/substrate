import { surfaceTiming } from "@substrate/contracts/motion";
import { metrics } from "@substrate/design-tokens";

import { useEffect } from "react";
import { Platform } from "react-native";

import { timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { haptic } from "@/components/ui/haptics";
import { cn } from "@/lib/utils";
import * as SwitchPrimitives from "@rn-primitives/switch";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

/** The thumb travels the track width (w-8) less its own size (size-4) and the 1px borders. */
const THUMB_TRAVEL = metrics.spacing.unit * 3.5;

function Switch({
  className,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof SwitchPrimitives.Root>) {
  const reduceMotion = useReduceMotion();
  const offset = useSharedValue(props.checked ? THUMB_TRAVEL : 0);
  useEffect(() => {
    offset.set(
      withTiming(
        props.checked ? THUMB_TRAVEL : 0,
        timing(surfaceTiming.switchThumbMs, reduceMotion),
      ),
    );
  }, [props.checked, offset, reduceMotion]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  return (
    <SwitchPrimitives.Root
      className={cn(
        "flex h-[1.15rem] w-8 shrink-0 flex-row items-center rounded-full border border-transparent",
        Platform.select({
          web: "focus-visible:border-ring focus-visible:ring-ring/50 peer inline-flex outline-none transition-colors focus-visible:ring-[3px] disabled:cursor-not-allowed",
        }),
        props.checked ? "bg-primary" : "bg-input dark:bg-input/80",
        props.disabled && "opacity-50",
        className,
      )}
      onCheckedChange={(checked) => {
        haptic("selection");
        onCheckedChange(checked);
      }}
      {...props}
    >
      <Animated.View style={thumb}>
        <SwitchPrimitives.Thumb
          className={cn(
            "bg-background size-4 rounded-full",
            Platform.select({
              web: "pointer-events-none block ring-0",
            }),
            props.checked ? "dark:bg-primary-foreground" : "dark:bg-foreground",
          )}
        />
      </Animated.View>
    </SwitchPrimitives.Root>
  );
}

export { Switch };
