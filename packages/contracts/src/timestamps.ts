import { z } from "zod";

/** Whether this runtime knows an IANA time zone, such as Europe/Berlin. */
export function knownTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The earliest expiry at or after `now`, in milliseconds, or undefined when none is left. */
export function nextExpiry(expiries: readonly (string | Date)[], now: number) {
  const upcoming = expiries.flatMap((expiry) => {
    const time = new Date(expiry).getTime();
    return time >= now ? [time] : [];
  });
  return upcoming.length ? Math.min(...upcoming) : undefined;
}

/** Timer delays above this wrap to 0 in browsers and overflow on some native platforms. */
const longestTimer = 2 ** 31 - 1;

/**
 * Calls `onDue` once `time` has passed. It waits again when a timer fires early, as when the clock
 * changes, or when the wait is longer than one timer can run. Returns a function that cancels it.
 */
export function waitUntil(time: number, onDue: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    const delay = time - Date.now() + 1;
    timer = setTimeout(delay > 0 ? wait : onDue, Math.min(Math.max(delay, 0), longestTimer));
  };
  wait();
  return () => clearTimeout(timer);
}

/** An absolute instant. Explicit offsets are accepted, then normalized to UTC. */
export const utcTimestamp = z.iso.datetime({ offset: true }).overwrite((value) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  // PostgreSQL cursors can distinguish instants within one JavaScript millisecond.
  const submillisecond = value.match(/\.(\d+)/)?.[1]?.slice(3) ?? "";
  return date.toISOString().replace(/Z$/, `${submillisecond}Z`);
});
