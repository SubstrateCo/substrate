export type HapticIntent =
  | "selection"
  | "longPress"
  | "success"
  | "warning"
  | "destructive"
  | "swipeThreshold";

/** The web preview has no haptic engine. */
export function haptic(_intent: HapticIntent) {}
