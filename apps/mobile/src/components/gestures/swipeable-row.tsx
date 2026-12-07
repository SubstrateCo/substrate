import {
  listTiming,
  rowSwipeAxis,
  rowSwipeCommits,
  rowSwipeOffset,
} from "@substrate/contracts/motion";

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { easeOut, timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { haptic, type HapticIntent } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme/provider";
import type { LucideIcon } from "lucide-react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const panGesture = () => Gesture.Pan();

export type SwipeAction = {
  /** Shown underneath while the row moves, and offered to screen readers as an action. */
  label: string;
  icon?: LucideIcon;
  onCommit: () => void;
};

/**
 * A row that reveals an action underneath when swiped sideways, like the web inbox. The swipe locks
 * horizontal after 12px when it is at least 1.5 times wider than tall, so vertical scrolling stays
 * free. Travel stops at 120px; releasing past 80px commits, with a haptic as the row crosses the
 * line. Screen readers get the same actions from the row's actions menu.
 */
export function SwipeableRow({
  swipeRight,
  swipeLeft,
  children,
}: {
  /** The action for a swipe toward the right, revealed on the leading edge. */
  swipeRight?: SwipeAction;
  /** The action for a swipe toward the left, revealed on the trailing edge. */
  swipeLeft?: SwipeAction;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const offset = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0 });
  const armed = useSharedValue(false);
  const canRight = !!swipeRight;
  const canLeft = !!swipeLeft;

  function commit(right: boolean) {
    (right ? swipeRight : swipeLeft)?.onCommit();
  }

  function feel(intent: HapticIntent) {
    haptic(intent);
  }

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
      let next = rowSwipeOffset(event.translationX);
      if ((next > 0 && !canRight) || (next < 0 && !canLeft)) next = 0;
      offset.set(next);
      const past = rowSwipeCommits(next);
      if (past && !armed.get()) scheduleOnRN(feel, "swipeThreshold");
      armed.set(past);
    })
    .onEnd(() => {
      "worklet";
      const moved = offset.get();
      if (rowSwipeCommits(moved)) scheduleOnRN(commit, moved > 0);
    })
    .onFinalize(() => {
      "worklet";
      armed.set(false);
      offset.set(withTiming(0, timing(listTiming.moveMs, reduceMotion, easeOut)));
    });

  const row = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  const leading = useAnimatedStyle(() => ({ opacity: offset.get() > 0 ? 1 : 0 }));
  const trailing = useAnimatedStyle(() => ({ opacity: offset.get() < 0 ? 1 : 0 }));

  const actions = [swipeRight, swipeLeft].filter((action) => action !== undefined);

  return (
    <View
      className="overflow-hidden rounded-lg"
      accessibilityActions={actions.map((action) => ({ name: action.label, label: action.label }))}
      onAccessibilityAction={(event) =>
        actions.find((action) => action.label === event.nativeEvent.actionName)?.onCommit()
      }
    >
      <View
        aria-hidden
        importantForAccessibility="no-hide-descendants"
        className="flex-row items-center justify-between bg-inset px-4"
        style={StyleSheet.absoluteFill}
      >
        <Animated.View style={leading}>
          {swipeRight ? <Reveal action={swipeRight} /> : null}
        </Animated.View>
        <Animated.View style={trailing}>
          {swipeLeft ? <Reveal action={swipeLeft} trailing /> : null}
        </Animated.View>
      </View>
      <GestureDetector gesture={swipe}>
        <Animated.View style={[{ backgroundColor: colors.surface }, row]}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

function Reveal({ action, trailing = false }: { action: SwipeAction; trailing?: boolean }) {
  return (
    <View
      className={trailing ? "flex-row-reverse items-center gap-2" : "flex-row items-center gap-2"}
    >
      {action.icon ? <Icon as={action.icon} className="size-4 text-muted-foreground" /> : null}
      <Text className="text-xs text-muted-foreground">{action.label}</Text>
    </View>
  );
}
