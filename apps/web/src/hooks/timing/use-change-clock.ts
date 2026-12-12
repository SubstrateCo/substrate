import { useCallback, useEffect, useRef, useState } from "react";

const hour = 3_600_000;

/**
 * When a view that shows `times` next changes: the first of those times still ahead, or the next
 * local midnight, and at most an hour away as a backstop.
 */
export function nextChange(now: number, times: readonly number[]) {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  let next = Math.min(midnight.getTime(), now + hour);
  for (const time of times) if (time > now && time < next) next = time;
  return next;
}

const sameTimes = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((time, index) => time === b[index]);

/**
 * A clock that moves only when the view changes: at the times the caller passes to `changesAt`
 * (such as event ends) and at midnight. A view that needs every minute, such as a now line, keeps
 * its own clock in a leaf.
 */
export function useChangeClock() {
  const [now, setNow] = useState(Date.now);
  const [times, setTimes] = useState<readonly number[]>([]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      const at = Date.now();
      timer = setTimeout(
        () => {
          setNow(Date.now());
          schedule();
        },
        nextChange(at, times) - at,
      );
    }
    const resync = () => {
      if (document.visibilityState !== "hidden") setNow(Date.now());
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", resync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resync);
    };
  }, [times]);
  const latest = useRef(times);
  // Equal times set no state. Even a state update that resolves to the same value can render the
  // caller again, and a caller that passes a new array from an effect would then loop.
  const changesAt = useCallback((next: readonly number[]) => {
    if (sameTimes(latest.current, next)) return;
    latest.current = next;
    setTimes(next);
  }, []);
  return { now, changesAt };
}
