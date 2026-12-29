import { dateInZone } from "@/lib/format/date";

const day = 86_400_000;

export function endOfMonthDate(timezone: string, now = Date.now()) {
  const today = dateInZone(now, timezone);
  const [year, month] = today.split("-").map(Number);
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
}

export function expirationThroughDate(date: string, timezone: string) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(midnight)) return "";
  const nextDate = new Date(midnight + day).toISOString().slice(0, 10);
  // Find the first instant of the next local date, including zones with a midnight DST change.
  let low = midnight - day;
  let high = midnight + 3 * day;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (dateInZone(middle, timezone) < nextDate) low = middle + 1;
    else high = middle;
  }
  return new Date(low).toISOString();
}

export function durationExpiration(days: number, now = Date.now()) {
  return new Date(now + days * day).toISOString();
}
