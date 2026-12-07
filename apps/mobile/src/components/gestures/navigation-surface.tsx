import { surfaceTiming } from "@substrate/contracts/motion";
import { metrics } from "@substrate/design-tokens";

import { useEffect } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { settleCloses, settleDuration } from "./settle";
import { easeDrawer, timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { useTheme } from "@/theme/provider";
import * as DialogPrimitive from "@rn-primitives/dialog";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

type NavigationSurfaceProps = {
  side: "left" | "right";
  fullScreen?: boolean;
  title?: string;
  onClose: () => void;
  children: (close: (afterClose?: () => void) => void) => React.ReactNode;
};

/** A drag must cover this distance toward closed before the surface follows the finger. */
const ACTIVATE_PX = 12;
/** A right-hand panel listens for the closing drag only along its leading edge. */
const EDGE_PX = 24;
const { openMs, closeMs } = surfaceTiming.sheet;

const panGesture = () => Gesture.Pan();

/**
 * A side drawer or panel. It slides in over 200ms on `ease-drawer`, follows the finger when dragged
 * toward closed, and on release settles open or closed by distance and velocity. Closing takes
 * 150ms, or less after a fast flick. Reduced motion makes every move instant.
 */
export function NavigationSurface({
  side,
  fullScreen = false,
  title,
  onClose,
  children,
}: NavigationSurfaceProps) {
  const { width, height } = useWindowDimensions();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const progress = useSharedValue(0);
  const closing = useSharedValue(false);
  let panelWidth = width;
  if (!fullScreen) panelWidth = side === "left" ? width * 0.83 : width - metrics.spacing.unit * 4;
  const direction = side === "left" ? -1 : 1;

  useEffect(() => {
    if (closing.get()) return;
    progress.set(withTiming(1, timing(openMs, reduceMotion, easeDrawer)));
  }, [progress, closing, reduceMotion]);

  function finish(afterClose?: () => void) {
    onClose();
    afterClose?.();
  }

  function dismiss(afterClose?: () => void) {
    if (closing.get()) return;
    closing.set(true);
    progress.set(
      withTiming(0, timing(closeMs, reduceMotion, easeDrawer), (finished) => {
        "worklet";
        if (finished) scheduleOnRN(finish, afterClose);
      }),
    );
  }

  const drag = panGesture()
    .activeOffsetX(
      direction > 0
        ? [-Number.MAX_SAFE_INTEGER, ACTIVATE_PX]
        : [-ACTIVATE_PX, Number.MAX_SAFE_INTEGER],
    )
    .failOffsetY([-ACTIVATE_PX, ACTIVATE_PX])
    .hitSlop(side === "right" ? { left: 0, width: EDGE_PX } : undefined)
    .onUpdate((event) => {
      "worklet";
      if (closing.get()) return;
      const travel = Math.max(0, event.translationX * direction);
      progress.set(1 - Math.min(1, travel / panelWidth));
    })
    .onEnd((event) => {
      "worklet";
      if (closing.get()) return;
      const travel = Math.max(0, event.translationX * direction);
      const velocity = event.velocityX * direction;
      if (settleCloses(travel, panelWidth, velocity)) {
        closing.set(true);
        const duration = settleDuration(panelWidth - travel, velocity, closeMs);
        progress.set(
          withTiming(0, timing(duration, reduceMotion, easeDrawer), (finished) => {
            "worklet";
            if (finished) scheduleOnRN(finish);
          }),
        );
      } else {
        const duration = settleDuration(travel, -velocity, openMs);
        progress.set(withTiming(1, timing(duration, reduceMotion, easeDrawer)));
      }
    });
  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panel = useAnimatedStyle(() => ({
    transform: [{ translateX: direction * panelWidth * (1 - progress.get()) }],
  }));

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogPrimitive.Portal>
        <View className="absolute inset-0 z-50 web:fixed" accessibilityViewIsModal>
          <Animated.View
            style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, scrim]}
            pointerEvents="none"
          />
          <DialogPrimitive.Overlay
            className="absolute inset-0"
            accessibilityLabel="Close panel"
            testID="panel-backdrop"
          />
          <GestureDetector gesture={drag}>
            <Animated.View
              testID={side === "left" ? "conversation-drawer" : "record-panel"}
              onAccessibilityEscape={() => dismiss()}
              style={[
                {
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  overflow: "hidden",
                  width: panelWidth,
                  [side]: 0,
                  backgroundColor: colors.surface,
                },
                panel,
              ]}
            >
              <DialogPrimitive.Content
                aria-describedby={undefined}
                style={{
                  width: panelWidth,
                  height,
                  paddingTop: insets.top,
                  paddingBottom: insets.bottom,
                  backgroundColor: colors.surface,
                }}
              >
                <DialogPrimitive.Title className="sr-only">
                  {title ?? (side === "left" ? "Channels and direct messages" : "Record details")}
                </DialogPrimitive.Title>
                <View className="flex-1">{children(dismiss)}</View>
              </DialogPrimitive.Content>
            </Animated.View>
          </GestureDetector>
        </View>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
