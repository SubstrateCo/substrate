import { useEffect, useState } from "react";

/**
 * The time to judge expiries by. It moves forward when the earliest future expiry passes, so a
 * ring disappears at its expiry without a read or a timer per second.
 */
export function useExpiryNow(expiries: readonly string[]) {
  const [now, setNow] = useState(Date.now);
  const next = expiries
    .map((expiry) => Date.parse(expiry))
    .filter((time) => time > now)
    .sort((a, b) => a - b)[0];
  useEffect(() => {
    if (next === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [next]);
  return now;
}
