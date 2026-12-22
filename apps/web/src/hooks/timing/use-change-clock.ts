import { useEffect, useState } from "react";

import { startVisibleClock } from "./clock";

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

/**
 * A clock that moves only when the view changes: at the times the caller passes
 * (such as event ends) and at midnight. A view that needs every minute, such as a now line, keeps
 * its own clock in a leaf.
 */
function useClockSchedule(times: readonly number[], onTick: (now: number) => void) {
  const key = times.join(",");
  useEffect(() => {
    const deadlines = key ? key.split(",").map(Number) : [];
    return startVisibleClock((at) => nextChange(at, deadlines), onTick);
  }, [key, onTick]);
}

export function useChangeClock(times: readonly number[] = []) {
  const [now, setNow] = useState(Date.now);
  useClockSchedule(times, setNow);
  return { now };
}

export function ChangeClock({
  times,
  onTick,
}: {
  times: readonly number[];
  onTick: (now: number) => void;
}) {
  useClockSchedule(times, onTick);
  return null;
}
