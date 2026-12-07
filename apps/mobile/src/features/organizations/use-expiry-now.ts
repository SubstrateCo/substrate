import { nextExpiry, waitUntil } from "@substrate/contracts/timestamps";

import { useEffect, useState } from "react";

/**
 * The current time, updated once each listed expiry passes, so an invitation reads "Expired" at
 * that moment without a periodic tick.
 */
export function useExpiryNow(expiries: readonly (string | Date)[] | undefined) {
  const [now, setNow] = useState(Date.now);
  const next = nextExpiry(expiries ?? [], now);
  useEffect(() => {
    if (next === undefined) return;
    return waitUntil(next, () => setNow(Date.now()));
  }, [next]);
  return now;
}
