import { listTiming, type ListExit } from "@substrate/contracts/motion";

import { useMemo, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { easeOut, timing } from "./curves";
import { useEnterMotion, type EnterKind } from "./enter";
import { useReduceMotion } from "./reduced-motion";
import Animated, {
  FadeOut,
  LinearTransition,
  withTiming,
  type EntryExitAnimationFunction,
  type ReduceMotion,
} from "react-native-reanimated";

function dropExit(reduceMotion: ReduceMotion): EntryExitAnimationFunction {
  const { durationMs, dropPx } = listTiming.exit.drop;
  const config = timing(durationMs, reduceMotion);
  return () => {
    "worklet";
    return {
      initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
      animations: {
        opacity: withTiming(0, config),
        transform: [{ translateY: withTiming(dropPx, config) }],
      },
    };
  };
}

/**
 * Row motion for a live list: the leaving row fades (`fade`, 150ms) or drops 4px (`drop`, 200ms)
 * while its siblings glide into place over 200ms. Pass `layout` to `itemLayoutAnimation` on an
 * `Animated.FlatList`, or use `MotionRow` for rows you render yourself.
 */
export function useListMotion(exit: ListExit) {
  const reduceMotion = useReduceMotion();
  return useMemo(
    () => ({
      exiting:
        exit === "drop"
          ? dropExit(reduceMotion)
          : FadeOut.duration(listTiming.exit.fade.durationMs)
              .easing(easeOut)
              .reduceMotion(reduceMotion),
      layout: LinearTransition.duration(listTiming.moveMs)
        .easing(easeOut)
        .reduceMotion(reduceMotion),
    }),
    [exit, reduceMotion],
  );
}

/**
 * One row of a live list. Give it a stable `key`. `enter` animates a row that arrived while the
 * person watched (see `useArrivedLive`); history renders still.
 */
export function MotionRow({
  exit = "fade",
  enter,
  style,
  children,
}: {
  exit?: ListExit;
  enter?: EnterKind | false;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const motion = useListMotion(exit);
  const entering = useEnterMotion(enter || "fade");
  return (
    <Animated.View
      style={style}
      entering={enter ? entering : undefined}
      exiting={motion.exiting}
      layout={motion.layout}
    >
      {children}
    </Animated.View>
  );
}
