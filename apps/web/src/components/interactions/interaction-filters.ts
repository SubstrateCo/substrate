import type {
  InteractionKind,
  InteractionDirectory,
  InteractionPeriod,
  InteractionTimeline,
} from "@substrate/contracts/context/interactions";

import { interactionKinds } from "./interaction-types";
import { withClause, type FilterValue } from "@/components/filters";

type FilterClause = NonNullable<FilterValue[string]>;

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
const interactionOriginValues = ["manual", "message_publication", "calendar_event"] as const;
const interactionScopes = ["related", "linked"] as const;
const countOperators = ["less than", "equal to", "greater than", "between"] as const;

function choice<T extends string>(
  value: FilterValue<InteractionFilterId>,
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
  value: FilterValue<InteractionFilterId>,
  current: InteractionFilters,
): InteractionFilters {
  return {
    days: choice(value, "period", interactionDays) ?? current.days,
    loggedBy: choice(value, "loggedBy", interactionLoggedBy) ?? current.loggedBy,
    kind: choice(value, "type", interactionKinds),
    origin: choice(value, "origin", interactionOriginValues),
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
function sourceCalendarsFrom(clause: FilterClause | undefined): SourceCalendarFilter {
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
