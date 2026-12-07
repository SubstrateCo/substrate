import type { CalendarGroup } from "@substrate/contracts/calendar/view/groups";

import type { FilterValue } from "@/components/filters";

export type CalendarFilterFieldId = "calendar";

export function hiddenCalendarsValue(
  hidden: ReadonlySet<string>,
  groups: readonly CalendarGroup[],
): FilterValue<CalendarFilterFieldId> {
  const listed = new Set(groups.flatMap((group) => group.calendars.map((c) => c.entityId)));
  const values = [...hidden].filter((id) => listed.has(id));
  return values.length ? { calendar: { operator: "is not", values } } : {};
}

export function hiddenCalendarsFrom(value: FilterValue<CalendarFilterFieldId>): Set<string> {
  return new Set(value.calendar?.values);
}
