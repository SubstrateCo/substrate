import type { CalendarEventSummary } from "@substrate/contracts/calendar";

type Copy = Pick<CalendarEventSummary, "icalUid" | "startsAt" | "calendarEntityId">;

/**
 * One row per meeting when several shown calendars hold a copy of the same invite, such as the
 * viewer's own calendar and a teammate's calendar shared with them. The copy on a primary
 * calendar wins, then the earliest in the list. Instances of a recurring meeting share an
 * iCalendar UID, so the start tells them apart.
 */
export function collapseSharedMeetings<T extends Copy>(
  events: readonly T[],
  primaryCalendarIds: ReadonlySet<string> = new Set(),
): T[] {
  const result: T[] = [];
  const positions = new Map<string, number>();
  for (const event of events) {
    if (!event.icalUid) {
      result.push(event);
      continue;
    }
    const key = `${event.icalUid}@${Date.parse(event.startsAt)}`;
    const position = positions.get(key);
    if (position === undefined) {
      positions.set(key, result.length);
      result.push(event);
    } else if (
      primaryCalendarIds.has(event.calendarEntityId) &&
      !primaryCalendarIds.has(result[position]!.calendarEntityId)
    )
      result[position] = event;
  }
  return result;
}
