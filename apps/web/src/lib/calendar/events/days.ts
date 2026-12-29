import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import {
  formatDateOnly,
  formatDateRange,
  formatDateTime,
  formatDayLabel,
  formatTime,
  formatTimeRange,
  isSameDay,
  parseDateOnly,
} from "@/lib/format/date";

export const calendarViewModes = ["agenda", "day", "week", "month"] as const;
export type CalendarViewMode = (typeof calendarViewModes)[number];
type CalendarEventTimes = Pick<CalendarEventSummary, "startsAt" | "endsAt" | "allDay">;

const agendaDays = 14;

export const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const startOfWeek = (date: Date) => addDays(startOfDay(date), -date.getDay());

export function viewAnchor(date: string | undefined, now: Date = new Date()) {
  return (date && parseDateOnly(date)) || startOfDay(now);
}

export function visibleDays(view: CalendarViewMode, anchor: Date): Date[] {
  if (view === "day") return [startOfDay(anchor)];
  if (view === "month") {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const count = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
    return Array.from({ length: count }, (_, index) => addDays(first, index));
  }
  const first = view === "week" ? startOfWeek(anchor) : startOfDay(anchor);
  const count = view === "week" ? 7 : agendaDays;
  return Array.from({ length: count }, (_, index) => addDays(first, index));
}

export function shiftAnchor(view: CalendarViewMode, anchor: Date, direction: 1 | -1) {
  if (view === "day") return formatDateOnly(addDays(anchor, direction));
  if (view === "month") {
    const first = new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return formatDateOnly(
      new Date(first.getFullYear(), first.getMonth(), Math.min(anchor.getDate(), last)),
    );
  }
  return formatDateOnly(addDays(anchor, direction * (view === "week" ? 7 : agendaDays)));
}

const allDayUtcDriftDays = 1;

export function eventRange(days: readonly Date[]) {
  const firstDay = days[0]!;
  const dayAfterLast = addDays(days.at(-1)!, 1);
  return {
    from: addDays(firstDay, -allDayUtcDriftDays).toISOString(),
    until: addDays(dayAfterLast, allDayUtcDriftDays).toISOString(),
  };
}

function utcDateAsLocal(date: Date) {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function eventSpan(event: CalendarEventTimes) {
  return localSpan(event.allDay, new Date(event.startsAt), new Date(event.endsAt));
}

function localSpan(allDay: boolean, from: Date, until: Date) {
  if (!allDay) return { start: from, end: until };
  const start = utcDateAsLocal(from);
  const end = utcDateAsLocal(until);
  return { start, end: end > start ? end : addDays(start, 1) };
}

export const eventEnded = (event: CalendarEventTimes, now: Date | number) =>
  eventSpan(event).end.getTime() <= new Date(now).getTime();

export function eventOnDay(event: CalendarEventTimes, day: Date) {
  const { start, end } = eventSpan(event);
  const dayStart = startOfDay(day);
  return spanOnDay(start, end, dayStart, addDays(dayStart, 1));
}

export function spanOnDay(start: Date, end: Date, dayStart: Date, dayEnd: Date) {
  if (start.getTime() === end.getTime()) return start >= dayStart && start < dayEnd;
  return start < dayEnd && end > dayStart;
}

/** One bucket per visible day, in chronological order. Local midnights can be 23 or 25 hours apart. */
export function eventsByDay(events: readonly CalendarEventSummary[], days: readonly Date[]) {
  const buckets = days.map((): CalendarEventSummary[] => []);
  if (!days.length) return buckets;
  const starts = days.map((day) => startOfDay(day).getTime());
  const ends = days.map((day) => addDays(day, 1).getTime());
  const sorted = events
    .map((event) => ({
      event,
      from: new Date(event.startsAt),
      until: new Date(event.endsAt),
    }))
    .sort((a, b) => {
      if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
      return (
        a.from.getTime() - b.from.getTime() ||
        b.until.getTime() - a.until.getTime() ||
        a.event.title.localeCompare(b.event.title) ||
        a.event.entityId.localeCompare(b.event.entityId)
      );
    });
  for (const { event, from, until } of sorted) {
    const { start, end } = localSpan(event.allDay, from, until);
    const first = start.getTime();
    if (Number.isNaN(first)) continue;
    const stop = end.getTime() === first ? first + 1 : end.getTime();
    // Find the first day ending after the start, then visit only overlapping days.
    let low = 0;
    let high = days.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (ends[mid]! <= first) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < days.length && starts[i]! < stop; i++) buckets[i]!.push(event);
  }
  return buckets;
}

export const eventTitle = (title: string) => title.trim() || "Untitled event";

export const eventDate = (event: CalendarEventTimes) => formatDateOnly(eventSpan(event).start);

export function agendaTimeLabel(event: CalendarEventTimes, day: Date) {
  if (event.allDay) return "All day";
  const { start, end } = eventSpan(event);
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);
  const startsBefore = start < dayStart;
  const endsAfter = end > dayEnd;
  if (startsBefore && endsAfter) return "All day";
  if (startsBefore) return `Until ${formatTime(end)}`;
  if (endsAfter) return `From ${formatTime(start)}`;
  return formatTimeRange(start, end);
}

export function eventWhenLabel(event: CalendarEventTimes, now: Date | number = Date.now()) {
  const { start, end } = eventSpan(event);
  if (event.allDay) {
    const last = addDays(end, -1);
    const days = isSameDay(start, last)
      ? formatDayLabel(start, now)
      : formatDateRange(start, last, now);
    return `${days} · All day`;
  }
  const lastMoment = new Date(end.getTime() - 1);
  if (end <= start || isSameDay(start, lastMoment))
    return `${formatDayLabel(start, now)} · ${formatTimeRange(start, end)}`;
  return `${formatDateTime(start, now)} – ${formatDateTime(end, now)}`;
}

export interface AgendaDay {
  key: string;
  day: Date;
  allDay: CalendarEventSummary[];
  timed: CalendarEventSummary[];
}

export function groupEventsByDay(
  events: readonly CalendarEventSummary[],
  days: readonly Date[],
  keep?: Date,
): AgendaDay[] {
  const buckets = eventsByDay(events, days);
  const kept = keep && formatDateOnly(keep);
  return days.flatMap((day, index) => {
    const key = formatDateOnly(day);
    const on = buckets[index]!;
    if (!on.length && key !== kept) return [];
    return [
      {
        key,
        day,
        allDay: on.filter((event) => event.allDay),
        timed: on.filter((event) => !event.allDay),
      },
    ];
  });
}
