import { useEffect, useState } from "react";
import { AppState } from "react-native";

/**
 * The time, ticking every `interval` while `active`. It pauses while the app is in the
 * background and catches up when the app returns.
 */
export function useNow(active: boolean, interval = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = undefined;
      if (AppState.currentState !== "active") return;
      timer = setInterval(() => setNow(Date.now()), interval);
    };
    start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setNow(Date.now());
      start();
    });
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [active, interval]);
  return now;
}
