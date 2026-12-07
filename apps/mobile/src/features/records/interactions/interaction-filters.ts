import {
  interactionWindow,
  type InteractionDays,
  type InteractionFilters,
} from "@substrate/contracts/context/interaction-filters";
import {
  interactionKinds,
  interactionOrigins,
  type InteractionTimeline,
} from "@substrate/contracts/context/interactions";

import { oneOf, type FilterValue } from "../filters";

type TimelinePeriod = Pick<InteractionTimeline, "from" | "until" | "allTime">;

/** The period of the contact and record timelines that have no filter bar. */
export function interactionPeriod(days: InteractionDays, now = new Date()) {
  const duration = days === "7" ? 7 : 30;
  const period: TimelinePeriod = {
    from: new Date(now.getTime() - duration * 86_400_000).toISOString(),
    until: now.toISOString(),
  };
  if (days === "all") period.allTime = "true";
  return period;
}

/** The filters the interactions filter bar shows, as the web's filter ids. */
export type InteractionFieldId =
  | "period"
  | "loggedBy"
  | "type"
  | "origin"
  | "frequency"
  | "scope"
  | "sourceCalendar";

const days = ["7", "30", "all"] as const;
const loggedBy = ["me", "anyone"] as const;
const scopes = ["related", "linked"] as const;

/** The filter bar's value for the filters, as the web shows them. */
export function interactionFieldValue(
  filters: InteractionFilters,
): FilterValue<InteractionFieldId> {
  const value: FilterValue<InteractionFieldId> = { period: [filters.days] };
  if (filters.loggedBy) value.loggedBy = [filters.loggedBy];
  if (filters.kind) value.type = [filters.kind];
  if (filters.origin) value.origin = [filters.origin];
  if (filters.repeat) value.frequency = ["repeat"];
  if (filters.scope) value.scope = [filters.scope];
  const calendars = filters.sourceCalendars?.sourceCalendarEntityIds;
  if (calendars?.length) value.sourceCalendar = calendars;
  return value;
}

/** The filters after a filter bar change. Required filters keep their value when cleared. */
export function interactionFiltersFrom(
  value: FilterValue<InteractionFieldId>,
  current: InteractionFilters,
): InteractionFilters {
  const calendars = value.sourceCalendar?.length ? [...value.sourceCalendar] : undefined;
  return {
    ...current,
    days: oneOf(value.period, days) ?? current.days,
    loggedBy: oneOf(value.loggedBy, loggedBy) ?? current.loggedBy,
    kind: oneOf(value.type, interactionKinds),
    origin: oneOf(value.origin, interactionOrigins),
    repeat: value.frequency?.[0] === "repeat",
    scope: oneOf(value.scope, scopes) ?? current.scope,
    sourceCalendars: {
      sourceCalendarEntityIds: calendars,
      excludedSourceCalendarEntityIds: undefined,
    },
  };
}

/** The timeline or directory request for the filters, in the viewer's time zone. */
export function interactionInput(organizationId: string, filters: InteractionFilters) {
  const { period } = interactionWindow(organizationId, filters.days === "7" ? 7 : 30);
  return {
    ...period,
    allTime: filters.days === "all" ? ("true" as const) : undefined,
    loggedBy: filters.loggedBy === "me" ? ("me" as const) : undefined,
    kind: filters.kind,
    origin: filters.origin,
    scope: filters.scope,
    sourceCalendarEntityIds: filters.sourceCalendars?.sourceCalendarEntityIds,
    excludedSourceCalendarEntityIds: filters.sourceCalendars?.excludedSourceCalendarEntityIds,
  };
}
