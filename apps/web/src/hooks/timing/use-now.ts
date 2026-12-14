import { useEffect, useEffectEvent, useState } from "react";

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
  return (notify: (now: number) => void, previous: number) => {
    listeners.add(notify);
    // Catch up a paused or slower clock without advancing a fresh subscriber.
    const now = Date.now();
    if (now - previous >= interval) notify(now);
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
  const lastTick = useEffectEvent(() => now);
  useEffect(() => {
    if (!active) return;
    let subscribe = clocks.get(interval);
    if (!subscribe) {
      subscribe = createClock(interval);
      clocks.set(interval, subscribe);
    }
    return subscribe(setNow, lastTick());
  }, [active, interval]);
  return now;
}
