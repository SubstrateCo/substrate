import { useCallback, useSyncExternalStore } from "react";

export function useMeetingVisibility(owner: Window = window) {
  const subscribe = useCallback(
    (changed: () => void) => {
      owner.document.addEventListener("visibilitychange", changed);
      return () => owner.document.removeEventListener("visibilitychange", changed);
    },
    [owner],
  );
  return useSyncExternalStore(
    subscribe,
    () => owner.document.visibilityState === "visible",
    () => true,
  );
}
