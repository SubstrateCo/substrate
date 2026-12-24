import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("focus", notify);
    window.addEventListener("blur", notify);
    document.addEventListener("visibilitychange", notify);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("focus", notify);
      window.removeEventListener("blur", notify);
      document.removeEventListener("visibilitychange", notify);
    }
  };
}

const foreground = () => document.visibilityState === "visible" && document.hasFocus();
const serverSnapshot = () => false;

/** Only decorative loops opt in; useful indicators remain visible without their pulse. */
export function useDecorativeMotion() {
  return useSyncExternalStore(subscribe, foreground, serverSnapshot);
}
