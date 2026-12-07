import type { PlatformOSType } from "react-native";

/**
 * The drill-in push of the web phone layout: the new screen slides in from the right while the old
 * one recedes to the left, and back reverses it.
 *
 * - iOS: the native push (`default`) is that parallax, with interactive swipe-back.
 * - Android: `ios_from_right` is the same slide and recede. Its duration is the system's short
 *   animation time; react-native-screens does not let JavaScript change it.
 * - Web (the Expo preview): `slide_from_right`.
 * - Reduced motion: no animation on any platform. Swipe-back still works on iOS.
 */
export function drillInAnimation(platform: PlatformOSType, reduceMotion: boolean) {
  if (reduceMotion) return "none" as const;
  if (platform === "android") return "ios_from_right" as const;
  if (platform === "ios") return "default" as const;
  return "slide_from_right" as const;
}
