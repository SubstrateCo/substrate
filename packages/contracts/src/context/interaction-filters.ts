import type { CrmTimelineMode } from "../crm/input.ts";
import { formatDateOnly, parseDateOnly } from "../format/date.ts";
import {
  interactionKinds,
  interactionOrigins,
  type InteractionKind,
  type InteractionDirectory,
  type InteractionPeriod,
  type InteractionTimeline,
} from "./interactions.ts";

/** One filter as the web filter bar holds it: an operator and its values. */
type FilterClause = {
  operator: "is" | "is not" | "less than" | "equal to" | "greater than" | "between";
  values: readonly string[];
};
type FilterValue<Id extends string = string> = Partial<Record<Id, FilterClause>>;
/** A value as a filter bar reads it, whose operators may be any the bar offers. */
type FilterInput<Id extends string> = Partial<
  Record<Id, { operator: string; values: readonly string[] }>
>;

function withClause<Id extends string>(
  value: FilterValue<Id>,
  id: Id,
  clause: FilterClause | undefined,
): FilterValue<Id> {
  const next: FilterValue<Id> = { ...value };
  if (clause?.values.length) next[id] = clause;
  else delete next[id];
  return next;
}

export type InteractionDays = "7" | "30" | "all";
export type InteractionOrigin = NonNullable<InteractionTimeline["origin"]>;
export type InteractionScope = NonNullable<InteractionTimeline["scope"]>;
export type InteractionLoggedBy = "me" | "anyone";
export type InteractionFilterId =
  | "period"
  | "loggedBy"
  | "type"
  | "origin"
  | "frequency"
  | "scope"
  | "sourceCalendar"
  | "count";

/** Included calendars ("is any of") or excluded calendars ("is none of"). */
export type SourceCalendarFilter = Pick<
  InteractionPeriod,
  "sourceCalendarEntityIds" | "excludedSourceCalendarEntityIds"
>;

export type InteractionFilters = {
  days: InteractionDays;
  loggedBy?: InteractionLoggedBy;
  kind?: InteractionKind;
  origin?: InteractionOrigin;
  repeat?: boolean;
  scope?: InteractionScope;
  sourceCalendars?: SourceCalendarFilter;
  countOperator?: InteractionDirectory["countOperator"];
  count?: number;
  countUntil?: number;
};

const interactionDays = ["7", "30", "all"] as const;
const interactionLoggedBy = ["me", "anyone"] as const;
const interactionScopes = ["related", "linked"] as const;
const countOperators = ["less than", "equal to", "greater than", "between"] as const;

function choice<T extends string>(
  value: FilterInput<InteractionFilterId>,
  id: InteractionFilterId,
  allowed: readonly T[],
) {
  const chosen = value[id]?.values[0];
  return allowed.find((candidate) => candidate === chosen);
}

export function interactionFilterValue(
  filters: InteractionFilters,
): FilterValue<InteractionFilterId> {
  const is = (chosen: string | undefined) =>
    chosen ? { operator: "is" as const, values: [chosen] } : undefined;
  let value = withClause<InteractionFilterId>({}, "period", is(filters.days));
  value = withClause(value, "loggedBy", is(filters.loggedBy));
  value = withClause(value, "type", is(filters.kind));
  value = withClause(value, "origin", is(filters.origin));
  value = withClause(value, "frequency", is(filters.repeat ? "repeat" : undefined));
  value = withClause(value, "sourceCalendar", sourceCalendarClause(filters.sourceCalendars));
  value = withClause(
    value,
    "count",
    filters.countOperator && filters.count !== undefined
      ? {
          operator: filters.countOperator,
          values: [
            String(filters.count),
            ...(filters.countUntil !== undefined ? [String(filters.countUntil)] : []),
          ],
        }
      : undefined,
  );
  return withClause(value, "scope", is(filters.scope));
}

export function interactionFiltersFrom(
  value: FilterInput<InteractionFilterId>,
  current: InteractionFilters,
): InteractionFilters {
  return {
    days: choice(value, "period", interactionDays) ?? current.days,
    loggedBy: choice(value, "loggedBy", interactionLoggedBy) ?? current.loggedBy,
    kind: choice(value, "type", interactionKinds),
    origin: choice(value, "origin", interactionOrigins),
    repeat: value.frequency?.values[0] === "repeat",
    scope: choice(value, "scope", interactionScopes) ?? current.scope,
    sourceCalendars: sourceCalendarsFrom(value.sourceCalendar),
    countOperator: countOperators.find((operator) => operator === value.count?.operator),
    count: value.count ? Number(value.count.values[0]) : undefined,
    countUntil: value.count?.operator === "between" ? Number(value.count.values[1]) : undefined,
  };
}

function sourceCalendarClause(filter: SourceCalendarFilter = {}): FilterClause | undefined {
  if (filter.excludedSourceCalendarEntityIds?.length)
    return { operator: "is not", values: filter.excludedSourceCalendarEntityIds };
  if (filter.sourceCalendarEntityIds?.length)
    return { operator: "is", values: filter.sourceCalendarEntityIds };
  return undefined;
}

/** Sets both keys, so a navigation that spreads the result clears the other operator. */
function sourceCalendarsFrom(
  clause: { operator: string; values: readonly string[] } | undefined,
): SourceCalendarFilter {
  const values = clause?.values.length ? [...clause.values] : undefined;
  const excluded = clause?.operator === "is not";
  return {
    sourceCalendarEntityIds: excluded ? undefined : values,
    excludedSourceCalendarEntityIds: excluded ? values : undefined,
  };
}

export function sameSourceCalendars(a?: SourceCalendarFilter, b?: SourceCalendarFilter) {
  return JSON.stringify(sourceCalendarClause(a)) === JSON.stringify(sourceCalendarClause(b));
}

export const sourceCalendarsOf = (period: SourceCalendarFilter): SourceCalendarFilter => ({
  sourceCalendarEntityIds: period.sourceCalendarEntityIds,
  excludedSourceCalendarEntityIds: period.excludedSourceCalendarEntityIds,
});

export type InteractionScopeFieldId = "scope";

const timelineModes: readonly CrmTimelineMode[] = ["linked", "participants"];

export function interactionScopeValue(mode: CrmTimelineMode): FilterValue<InteractionScopeFieldId> {
  return { scope: { operator: "is", values: [mode] } };
}

export function interactionScopeMode(
  value: FilterInput<InteractionScopeFieldId>,
  current: CrmTimelineMode,
): CrmTimelineMode {
  return timelineModes.find((mode) => mode === value.scope?.values[0]) ?? current;
}

export function interactionDay(period: InteractionPeriod, day: string): InteractionPeriod {
  const start = parseDateOnly(day)!;
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  return { ...period, from: start.toISOString(), until: end.toISOString() };
}

export function interactionWindow(organizationId: string, days: number, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dates = Array.from({ length: days }, (_, i) =>
    formatDateOnly(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)),
  );
  const period: InteractionPeriod = {
    organizationId,
    from: start.toISOString(),
    until: end.toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  return { period, dates };
}
