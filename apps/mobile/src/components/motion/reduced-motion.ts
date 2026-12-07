import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

import { ReduceMotion, useReducedMotion as useStartupReducedMotion } from "react-native-reanimated";

/*
 * Reanimated reads the system setting once, at startup, so `ReduceMotion.System` misses a change
 * made while the app runs. This store follows the live setting; one subscription serves the app.
 */
let live: boolean | undefined;
let watching = false;
const listeners = new Set<() => void>();

function update(reduced: boolean) {
  if (live === reduced) return;
  live = reduced;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    AccessibilityInfo.addEventListener("reduceMotionChanged", update);
    void AccessibilityInfo.isReduceMotionEnabled().then(update);
  }
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => live;

/** Whether the person asked for reduced motion, updated when they change the setting. */
export function useReducedMotion() {
  const startup = useStartupReducedMotion();
  return useSyncExternalStore(subscribe, snapshot, snapshot) ?? startup;
}

/** The Reanimated setting for an animation that should follow the live system choice. */
export function useReduceMotion() {
  return useReducedMotion() ? ReduceMotion.Always : ReduceMotion.Never;
}
