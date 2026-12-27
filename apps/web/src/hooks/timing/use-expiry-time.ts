import { useEffect, useState } from "react";

import { startVisibleClock } from "./clock";

export function useExpiryTime(expiries: readonly (string | Date)[] = []) {
  const [now, setNow] = useState(Date.now);
  const key = expiries.map((expiry) => new Date(expiry).getTime()).join(",");
  const [previous, setPrevious] = useState(key);
  if (key !== previous) {
    setPrevious(key);
    setNow(Date.now);
  }
  const next = Math.min(
    ...expiries.flatMap((expiry) => {
      const time = new Date(expiry).getTime();
      return time >= now ? [time] : [];
    }),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    return startVisibleClock(
      (at) => (at <= next ? next + 1 : null),
      (at) => {
        if (at > next) setNow(at);
      },
    );
  }, [next]);
  return now;
}
