import type { FilterValue } from "@/components/filters";
import type { CalendarGroup } from "@/lib/calendar/groups";

export type CalendarFilterFieldId = "calendar";

export function listedCalendarIds(groups: readonly CalendarGroup[]) {
  return groups.flatMap((group) => group.calendars.map((calendar) => calendar.entityId));
}

export function visibleCalendarsValue(
  hidden: ReadonlySet<string>,
  groups: readonly CalendarGroup[],
): FilterValue<CalendarFilterFieldId> {
  const listed = listedCalendarIds(groups);
  const values = listed.filter((id) => !hidden.has(id));
  if (!listed.length) return {};
  return {
    calendar: {
      operator: values.length ? "is" : "is not",
      values: values.length ? values : listed,
    },
  };
}

export function hiddenCalendarsFrom(
  value: FilterValue<CalendarFilterFieldId>,
  groups: readonly CalendarGroup[],
): Set<string> {
  const clause = value.calendar;
  if (!clause) return new Set();
  if (clause.operator === "is not") return new Set(clause.values);
  const shown = new Set(clause.values);
  return new Set(listedCalendarIds(groups).filter((id) => !shown.has(id)));
}
