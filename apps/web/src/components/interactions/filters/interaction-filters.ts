import {
  interactionKinds,
  interactionOrigins,
  interactionDayRanges,
  interactionDirectory,
  interactionTimeline,
  type InteractionKind,
  type InteractionDirectory,
  type InteractionCalendarFilter,
  type InteractionPeriod,
  type InteractionTimeline,
} from "@substrate/contracts/context/interactions";
import type { CrmTimelineMode } from "@substrate/contracts/crm/input";

import { useNavigate, useSearch } from "@tanstack/react-router";

import { interactionLoggedBy } from "../interaction-types";
import { withClause, type FilterValue } from "@/components/filters";
import { formatDateOnly, parseDateOnly } from "@/lib/format/date";

type FilterClause = NonNullable<FilterValue[string]>;

export type InteractionDays = (typeof interactionDayRanges)[number];
export type InteractionOrigin = NonNullable<InteractionTimeline["origin"]>;
export type InteractionScope = NonNullable<InteractionTimeline["scope"]>;
export type InteractionLoggedBy = (typeof interactionLoggedBy)[number];
export type InteractionFilterId =
  | "period"
  | "loggedBy"
  | "type"
  | "origin"
  | "frequency"
  | "scope"
  | "sourceCalendar"
  | "count";

export type InteractionFilters = {
  days: InteractionDays;
  loggedBy?: InteractionLoggedBy;
  kind?: InteractionKind;
  origin?: InteractionOrigin;
  repeat?: boolean;
  scope?: InteractionScope;
  sourceCalendars?: InteractionCalendarFilter;
  countOperator?: InteractionDirectory["countOperator"];
  count?: number;
  countUntil?: number;
};

const interactionScopes = interactionTimeline.shape.scope.unwrap().options;
const countOperators = interactionDirectory.shape.countOperator.unwrap().options;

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
    days: choice(value, "period", interactionDayRanges) ?? current.days,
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

function sourceCalendarClause(filter: InteractionCalendarFilter = {}): FilterClause | undefined {
  if (filter.excludedSourceCalendarEntityIds?.length)
    return { operator: "is not", values: filter.excludedSourceCalendarEntityIds };
  if (filter.sourceCalendarEntityIds?.length)
    return { operator: "is", values: filter.sourceCalendarEntityIds };
  return undefined;
}

/** Sets both keys, so a navigation that spreads the result clears the other operator. */
function sourceCalendarsFrom(clause: FilterClause | undefined): InteractionCalendarFilter {
  const values = clause?.values.length ? [...clause.values] : undefined;
  const excluded = clause?.operator === "is not";
  return {
    sourceCalendarEntityIds: excluded ? undefined : values,
    excludedSourceCalendarEntityIds: excluded ? values : undefined,
  };
}

export function sameSourceCalendars(a?: InteractionCalendarFilter, b?: InteractionCalendarFilter) {
  return JSON.stringify(sourceCalendarClause(a)) === JSON.stringify(sourceCalendarClause(b));
}

/** Local filters replace the current entry; shared filters and profile tabs push a new one. */
export function useInteractionSearch() {
  const params = useSearch({ from: "/_authenticated/_frame/_workspace/interactions/" });
  const navigate = useNavigate({ from: "/interactions/" });
  const setParams = (next: Partial<typeof params>, replace = true) =>
    void navigate({
      to: "/interactions",
      search: (previous) => ({ ...previous, ...next }),
      replace,
    });
  const push = (next: Partial<typeof params>) => setParams(next, false);
  function listFilters(
    local: Partial<InteractionFilters>,
    update: (next: InteractionFilters) => void,
  ) {
    const current = { days: params.days, sourceCalendars: params, ...local };
    return {
      value: interactionFilterValue(current),
      onValueChange(value: FilterValue<InteractionFilterId>) {
        const next = interactionFiltersFrom(value, current);
        update(next);
        if (next.sourceCalendars && !sameSourceCalendars(next.sourceCalendars, params))
          push(next.sourceCalendars);
        if (next.days !== params.days) push({ days: next.days });
        if (local.scope && next.scope !== local.scope) setParams({ profileScope: next.scope });
        if (local.loggedBy && next.loggedBy !== local.loggedBy) push({ loggedBy: next.loggedBy });
      },
    };
  }
  return { params, setParams, push, listFilters };
}

export type InteractionScopeFieldId = "scope";

const timelineModes: readonly CrmTimelineMode[] = ["linked", "participants"];

export function interactionScopeValue(mode: CrmTimelineMode): FilterValue<InteractionScopeFieldId> {
  return { scope: { operator: "is", values: [mode] } };
}

export function interactionScopeMode(
  value: FilterValue<InteractionScopeFieldId>,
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
