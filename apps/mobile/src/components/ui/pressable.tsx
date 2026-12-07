import { surfaceTiming } from "@substrate/contracts/motion";

import { Pressable as RNPressable, type StyleProp, type ViewStyle } from "react-native";

import { timing } from "@/components/motion/curves";
import { useReduceMotion, useReducedMotion } from "@/components/motion/reduced-motion";
import { cssInterop } from "nativewind";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

const AnimatedPressable = Animated.createAnimatedComponent(RNPressable);

type PressableProps = Omit<React.ComponentProps<typeof RNPressable>, "style" | "ref"> & {
  style?: StyleProp<ViewStyle>;
  /** Scales to 97% while pressed. Off under reduced motion. */
  pressScale?: boolean;
};

/** The shared touch target: a Pressable that gives under the finger like the web `Button`. */
function Pressable({
  pressScale = true,
  disabled,
  onPressIn,
  onPressOut,
  style,
  ...props
}: PressableProps) {
  const reduced = useReducedMotion();
  const reduceMotion = useReduceMotion();
  const scale = useSharedValue(1);
  const pressed = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const config = timing(surfaceTiming.press.durationMs, reduceMotion);
  return (
    <AnimatedPressable
      {...props}
      disabled={disabled}
      onPressIn={(event) => {
        if (pressScale && !reduced && !disabled)
          scale.set(withTiming(surfaceTiming.press.scale, config));
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.set(withTiming(1, config));
        onPressOut?.(event);
      }}
      style={[style, pressed]}
    />
  );
}

// NativeWind resolves `className` here and hands this component a plain style. Resolving it on
// the animated component instead drops layout classes on native.
cssInterop(Pressable, { className: "style" });

export { Pressable };
export type { PressableProps };
