import { arrivedLive, enterTiming } from "@substrate/contracts/motion";

import { useMemo, useState } from "react";

import { easeOut } from "./curves";
import { useReduceMotion } from "./reduced-motion";
import { FadeIn, FadeInDown } from "react-native-reanimated";

export type EnterKind = "fade" | "rise";

/**
 * The `entering` animation for something that arrives while the person watches: `fade` for a
 * message row, `rise` for a card that lifts 4px into place. Pair it with `useArrivedLive` so
 * history never animates.
 */
export function useEnterMotion(kind: EnterKind) {
  const reduceMotion = useReduceMotion();
  return useMemo(
    () =>
      kind === "fade"
        ? FadeIn.duration(enterTiming.fadeMs).easing(easeOut).reduceMotion(reduceMotion)
        : FadeInDown.duration(enterTiming.riseMs)
            .easing(easeOut)
            .withInitialValues({ opacity: 0, transform: [{ translateY: enterTiming.risePx }] })
            .reduceMotion(reduceMotion),
    [kind, reduceMotion],
  );
}

/** Whether an item was created within 10 seconds of this view mounting. */
export function useArrivedLive(createdAt: string | Date) {
  const [mountedAt] = useState(Date.now);
  return arrivedLive(mountedAt, createdAt);
}
