import { useEffect, useState } from "react";

const clocks = new Map<number, ReturnType<typeof createClock>>();

function createClock(interval: number) {
  const listeners = new Set<(now: number) => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  function tick() {
    const now = Date.now();
    for (const notify of listeners) notify(now);
  }
  function resync() {
    clearInterval(timer);
    if (document.visibilityState === "hidden") return;
    tick();
    timer = setInterval(tick, interval);
  }
  document.addEventListener("visibilitychange", resync);
  resync();
  return (notify: (now: number) => void) => {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resync);
      clocks.delete(interval);
    };
  };
}

export function useNow(active: boolean, interval = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    let subscribe = clocks.get(interval);
    if (!subscribe) {
      subscribe = createClock(interval);
      clocks.set(interval, subscribe);
    }
    // A clock that was paused, or ticked slower, is stale when it starts; a fresh one keeps its
    // value, so this does not render again.
    // oxlint-disable-next-line react/set-state-in-effect -- Refreshes a stale time when the clock starts; an equal value skips the render.
    setNow((previous) => (Date.now() - previous >= interval ? Date.now() : previous));
    return subscribe(setNow);
  }, [active, interval]);
  return now;
}
