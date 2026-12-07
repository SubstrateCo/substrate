import { foldTiming } from "@substrate/contracts/motion";

import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { LayoutChangeEvent } from "react-native";

import { easeOut, timing } from "./curves";
import { useReduceMotion, useReducedMotion } from "./reduced-motion";
import Animated, {
  FadeInUp,
  FadeOut,
  LayoutAnimationConfig,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

const AUTO = -1;

/**
 * Folds a card into its result when `state` changes: the height eases over 260ms while the old
 * content fades out in 140ms and the new content fades in over 200ms after 80ms. Content changes
 * within one state resize at once. Reduced motion swaps the content instantly.
 */
export function Fold({ state, children }: { state: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  const reduceMotion = useReduceMotion();
  const height = useSharedValue(AUTO);
  const measured = useRef(AUTO);
  const shown = useRef(state);

  // Hold the old height before the new content lays out, so the change starts from where it was.
  useLayoutEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    if (!reduced && measured.current !== AUTO) height.set(measured.current);
  }, [state, reduced, height]);

  const motion = useMemo(
    () => ({
      entering: FadeInUp.duration(foldTiming.inMs)
        .delay(foldTiming.inDelayMs)
        .easing(easeOut)
        .withInitialValues({ opacity: 0, transform: [{ translateY: -foldTiming.inShiftPx }] })
        .reduceMotion(reduceMotion),
      exiting: FadeOut.duration(foldTiming.outMs).easing(easeOut).reduceMotion(reduceMotion),
    }),
    [reduceMotion],
  );

  const frame = useAnimatedStyle(() =>
    height.get() === AUTO ? {} : { height: height.get(), overflow: "hidden" },
  );

  function onLayout(event: LayoutChangeEvent) {
    const next = event.nativeEvent.layout.height;
    measured.current = next;
    if (height.get() === AUTO) return;
    height.set(
      withTiming(next, timing(foldTiming.heightMs, reduceMotion), (finished) => {
        "worklet";
        if (finished) height.set(AUTO);
      }),
    );
  }

  // The first content and the unmount stay still; only a change of state folds.
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <Animated.View style={frame}>
        <Animated.View
          key={state}
          onLayout={onLayout}
          entering={motion.entering}
          exiting={motion.exiting}
        >
          {children}
        </Animated.View>
      </Animated.View>
    </LayoutAnimationConfig>
  );
}
