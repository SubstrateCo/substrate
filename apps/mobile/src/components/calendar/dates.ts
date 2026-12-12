import type { CalendarEventSummary } from "@substrate/contracts/calendar";

export function shift(day: Date, days = 0, months = 0) {
  const first = new Date(day.getFullYear(), day.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  first.setDate(Math.min(last.getDate(), day.getDate()) + days);
  return first;
}

export function monthWeeks(day: Date) {
  const first = shift(day, 1 - day.getDate());
  const weeks = [];
  for (let i = -first.getDay(); i <= 0 || shift(first, i).getMonth() === day.getMonth(); i += 7) {
    weeks.push(Array.from({ length: 7 }, (_, j) => shift(first, i + j)));
  }
  return weeks;
}

export function occurs(
  event: Pick<CalendarEventSummary, "startsAt" | "endsAt" | "allDay">,
  day: Date,
) {
  const boundary = (date: Date) =>
    event.allDay ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) : date.getTime();
  return (
    Date.parse(event.startsAt) < boundary(shift(day, 1)) && Date.parse(event.endsAt) > boundary(day)
  );
}

export function dateLabel(day: Date) {
  return day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function clock(time: string) {
  return new Date(time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function eventDate(event: CalendarEventSummary, end = false) {
  const date = new Date(end ? event.endsAt : event.startsAt);
  if (!event.allDay) return date;
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - Number(end));
}
