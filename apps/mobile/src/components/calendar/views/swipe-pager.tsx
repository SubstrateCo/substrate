import { rowSwipeAxis, surfaceTiming } from "@substrate/contracts/motion";

import { useEffect, useEffectEvent, type ReactNode } from "react";
import { useWindowDimensions } from "react-native";

import { timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { haptic } from "@/components/ui/haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const panGesture = () => Gesture.Pan();
const commitDistance = 72;
const commitVelocity = 600;

/**
 * Moves to the previous or next period with a horizontal swipe. The page follows the finger;
 * past 72px or a fast flick it slides away, and once `page` names the new period it slides in
 * from the other side. Vertical scrolling inside stays free: the pan starts only on a clearly
 * horizontal drag, by the same rule as row swipes.
 */
export function SwipePager({
  page,
  onStep,
  children,
}: {
  /** Names the shown period; a change after a swipe brings the new page in. */
  page: string;
  onStep: (direction: 1 | -1) => void;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const offset = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0 });
  /** The side the next page comes in from after a swipe, or 0 when no swipe is waiting. */
  const incoming = useSharedValue(0);
  const config = timing(surfaceTiming.dialog.openMs, reduceMotion);

  const slideIn = useEffectEvent(() => {
    const direction = incoming.get();
    if (!direction) return;
    incoming.set(0);
    offset.set(direction * width * 0.2);
    offset.set(withTiming(0, config));
  });
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The new page slides in once it has rendered.
  useEffect(() => slideIn(), [page]);

  function step(direction: 1 | -1) {
    haptic("selection");
    incoming.set(direction);
    onStep(direction);
  }

  // Decide the axis by hand, as rows do: the scroll view below would otherwise keep the touch.
  const swipe = panGesture()
    .manualActivation(true)
    .onTouchesDown((event) => {
      "worklet";
      const touch = event.allTouches.at(0);
      if (touch) start.set({ x: touch.absoluteX, y: touch.absoluteY });
    })
    .onTouchesMove((event, manager) => {
      "worklet";
      const touch = event.allTouches.at(0);
      if (!touch) return;
      const origin = start.get();
      const axis = rowSwipeAxis(touch.absoluteX - origin.x, touch.absoluteY - origin.y);
      if (axis === true) manager.activate();
      else if (axis === false) manager.fail();
    })
    .onUpdate((event) => {
      "worklet";
      offset.set(event.translationX * 0.6);
    })
    .onEnd((event) => {
      "worklet";
      const far =
        Math.abs(event.translationX) > commitDistance || Math.abs(event.velocityX) > commitVelocity;
      if (!far) {
        offset.set(withTiming(0, config));
        return;
      }
      const direction = event.translationX < 0 ? 1 : -1;
      offset.set(
        withTiming(-direction * width * 0.35, config, (finished) => {
          "worklet";
          if (finished) scheduleOnRN(step, direction);
        }),
      );
    });

  const style = useAnimatedStyle(() => ({
    flex: 1,
    transform: [{ translateX: offset.get() }],
    opacity: 1 - Math.min(0.5, Math.abs(offset.get()) / width),
  }));

  return (
    <GestureDetector gesture={swipe}>
      <Animated.View style={style}>{children}</Animated.View>
    </GestureDetector>
  );
}
