import { surfaceTiming } from "@substrate/contracts/motion";

import { useMemo } from "react";

import { easeOut } from "./curves";
import { useReduceMotion } from "./reduced-motion";
import { FadeIn, FadeOut, Keyframe } from "react-native-reanimated";

type Surface = "dialog" | "menu";

/**
 * Enter and exit motion for a floating surface: it fades in while it scales up from 97%, and
 * reverses faster on close. Dialogs take 200ms / 150ms, menus and popovers 150ms / 100ms.
 */
export function useSurfaceMotion(surface: Surface) {
  const reduceMotion = useReduceMotion();
  return useMemo(() => {
    const { openMs, closeMs, fromScale } = surfaceTiming[surface];
    return {
      entering: new Keyframe({
        0: { opacity: 0, transform: [{ scale: fromScale }] },
        100: { opacity: 1, transform: [{ scale: 1 }], easing: easeOut },
      })
        .duration(openMs)
        .reduceMotion(reduceMotion),
      exiting: new Keyframe({
        0: { opacity: 1, transform: [{ scale: 1 }] },
        100: { opacity: 0, transform: [{ scale: fromScale }], easing: easeOut },
      })
        .duration(closeMs)
        .reduceMotion(reduceMotion),
    };
  }, [surface, reduceMotion]);
}

/** The scrim behind a dialog or sheet: 200ms in, 150ms out. */
export function useOverlayMotion() {
  const reduceMotion = useReduceMotion();
  return useMemo(() => {
    const { openMs, closeMs } = surfaceTiming.dialog;
    return {
      entering: FadeIn.duration(openMs).easing(easeOut).reduceMotion(reduceMotion),
      exiting: FadeOut.duration(closeMs).easing(easeOut).reduceMotion(reduceMotion),
    };
  }, [reduceMotion]);
}
