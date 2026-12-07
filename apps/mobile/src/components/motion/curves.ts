import { metrics } from "@substrate/design-tokens";

import { Easing, type ReduceMotion, type WithTimingConfig } from "react-native-reanimated";

/** `--ease-out` from the web tokens: controls, dialogs, menus, live changes. */
export const easeOut = Easing.bezier(...metrics.motion.easing.out);

/** `--ease-drawer` from the web tokens: sheets and drawers. */
export const easeDrawer = Easing.bezier(...metrics.motion.easing.drawer);

export function timing(
  duration: number,
  reduceMotion: ReduceMotion,
  easing: typeof easeOut = easeOut,
): WithTimingConfig {
  "worklet";
  return { duration, easing, reduceMotion };
}
