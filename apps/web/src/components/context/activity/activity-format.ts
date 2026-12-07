import {
  formatDateTime,
  formatFullTimestamp,
  formatTime,
  isSameDay,
  toDate,
  type DateInput,
} from "@substrate/contracts/format/date";

type TimedActivity = { id: string; createdAt: string };

export function orderActivity<T extends TimedActivity>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const time = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (time !== 0) return time;
    if (a.id === b.id) return 0;
    return a.id < b.id ? 1 : -1;
  });
}

export function activityTime(value: string, now: DateInput = Date.now()) {
  const date = toDate(value);
  if (!date) return undefined;
  const iso = date.toISOString();
  return {
    iso,
    label: isSameDay(date, now) ? formatTime(date) : formatDateTime(date, now),
    full: `${formatFullTimestamp(date)} (${iso})`,
  };
}
