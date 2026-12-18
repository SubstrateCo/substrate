import { useEffect, useState } from "react";

import { startVisibleClock } from "./clock";

export function useExpiryTime(expiries: readonly (string | Date)[] = []) {
  const [now, setNow] = useState(Date.now);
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
