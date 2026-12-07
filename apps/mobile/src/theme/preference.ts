import { useSyncExternalStore } from "react";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { colorScheme } from "nativewind";

export type ThemePreference = "light" | "dark" | "system";

const storageKey = "substrate.theme";
let current: ThemePreference = "system";
const listeners = new Set<() => void>();

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function apply(theme: ThemePreference) {
  current = theme;
  colorScheme.set(theme);
  for (const listener of listeners) listener();
}

/** Applies the theme stored on this device. The app waits for it, so it never flashes. */
export async function loadThemePreference() {
  const read = AsyncStorage.getItem(storageKey).catch(() => null);
  // A slow storage read must not hold the app on a blank screen; it applies when it arrives.
  void read.then((stored) => {
    if (isThemePreference(stored) && stored !== current) apply(stored);
  });
  await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 300))]);
}

/** Changes the theme and keeps it on this device, as the web keeps it in local storage. */
export function setThemePreference(theme: ThemePreference) {
  apply(theme);
  void AsyncStorage.setItem(storageKey, theme).catch(() => {});
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The chosen theme: light, dark, or the system's. */
export function useThemePreference() {
  return useSyncExternalStore(subscribe, () => current);
}
