const day = 86_400_000;

export type RoutineEnding = "never" | "duration" | "date" | "runs" | "both";
export const routineEndings: { value: RoutineEnding; label: string }[] = [
  { value: "never", label: "Never" },
  { value: "duration", label: "After a duration" },
  { value: "date", label: "On a date" },
  { value: "runs", label: "After a run count" },
  { value: "both", label: "On a date or after a run count" },
];

/** How a saved routine ends, from its deadline and run limit. */
export function initialRoutineEnding(draft: {
  expiresAt?: string | null;
  maxRuns?: number | null;
}): RoutineEnding {
  if (draft.expiresAt && draft.maxRuns) return "both";
  if (draft.expiresAt) return "date";
  if (draft.maxRuns) return "runs";
  return "never";
}

export function dateInZone(value: number, timezone: string) {
  // oxlint-disable-next-line design/no-adhoc-date-format -- Calendar arithmetic needs ISO date parts, not a display label.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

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
