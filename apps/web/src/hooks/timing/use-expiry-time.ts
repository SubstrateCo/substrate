import { nextExpiry, waitUntil } from "@substrate/contracts/timestamps";

import { useEffect, useState } from "react";

export function useExpiryTime(expiries: readonly (string | Date)[] = []) {
  const [now, setNow] = useState(Date.now);
  const next = nextExpiry(expiries, now);
  useEffect(() => {
    if (next === undefined) return;
    return waitUntil(next, () => setNow(Date.now()));
  }, [next]);
  return now;
}
