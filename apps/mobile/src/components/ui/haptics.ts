import * as Haptics from "expo-haptics";

/** Why the device should respond. Primitives choose the feel; callers name the moment. */
export type HapticIntent =
  | "selection"
  | "longPress"
  | "success"
  | "warning"
  | "destructive"
  | "swipeThreshold";

const feedback: Record<HapticIntent, () => Promise<void>> = {
  selection: () => Haptics.selectionAsync(),
  longPress: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  swipeThreshold: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  destructive: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
};

/** Plays a haptic. A device without a haptic engine ignores it. */
export function haptic(intent: HapticIntent) {
  feedback[intent]().catch(() => undefined);
}
