import { useEffect, useEffectEvent, useState } from "react";

import { startVisibleClock } from "./clock";

const clocks = new Map<number, ReturnType<typeof createClock>>();

function createClock(interval: number) {
  const listeners = new Set<(now: number) => void>();
  const stop = startVisibleClock(
    (now) => now + interval,
    (now) => {
      for (const notify of listeners) notify(now);
    },
  );
  return (notify: (now: number) => void, previous: number) => {
    listeners.add(notify);
    // Catch up a paused or slower clock without advancing a fresh subscriber.
    const now = Date.now();
    if (now - previous >= interval) notify(now);
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      stop();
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
