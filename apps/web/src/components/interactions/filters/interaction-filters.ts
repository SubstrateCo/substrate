import type { ContactTimelineMode } from "@substrate/contracts/contacts/records";
import {
  interactionDayRanges,
  interactionDirectory,
  interactionKinds,
  interactionOrigins,
  interactionTimeline,
  type InteractionCalendarFilter,
  type InteractionDirectory,
  type InteractionKind,
  type InteractionPeriod,
  type InteractionTimeline,
} from "@substrate/contracts/context/interactions";

import { useNavigate, useSearch } from "@tanstack/react-router";

import { interactionPreferences } from "../interaction-availability";
import { interactionLoggedBy } from "../interaction-types";
import { useInteractionFields } from "../use-interaction-fields";
import { withClause, type FilterValue } from "@/components/filters";
import { formatDateOnly, parseDateOnly } from "@/lib/format/date";

type FilterClause = NonNullable<FilterValue[string]>;
export type InteractionDays = (typeof interactionDayRanges)[number];
type InteractionOrigin = NonNullable<InteractionTimeline["origin"]>;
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

const choice = <T extends string>(
  value: FilterValue<InteractionFilterId>,
  id: InteractionFilterId,
  allowed: readonly T[],
) => allowed.find((candidate) => candidate === value[id]?.values[0]);

function sourceCalendarClause(filter: InteractionCalendarFilter = {}): FilterClause | undefined {
  if (filter.excludedSourceCalendarEntityIds?.length)
    return { operator: "is not", values: filter.excludedSourceCalendarEntityIds };
  if (filter.sourceCalendarEntityIds?.length)
    return { operator: "is", values: filter.sourceCalendarEntityIds };
  return undefined;
}

export function interactionFilterValue(
  filters: InteractionFilters,
): FilterValue<InteractionFilterId> {
  const is = (chosen: string | undefined) =>
    chosen ? { operator: "is" as const, values: [chosen] } : undefined;
  const clauses: [InteractionFilterId, FilterClause | undefined][] = [
    ["period", is(filters.days)],
    ["loggedBy", is(filters.loggedBy)],
    ["type", is(filters.kind)],
    ["origin", is(filters.origin)],
    ["frequency", is(filters.repeat ? "repeat" : undefined)],
    ["sourceCalendar", sourceCalendarClause(filters.sourceCalendars)],
    [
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
    ],
    ["scope", is(filters.scope)],
  ];
  return clauses.reduce<FilterValue<InteractionFilterId>>(
    (acc, [id, clause]) => withClause(acc, id, clause),
    {},
  );
}

export function interactionFiltersFrom(
  value: FilterValue<InteractionFilterId>,
  current: InteractionFilters,
): InteractionFilters {
  const calValues = value.sourceCalendar?.values.length
    ? [...value.sourceCalendar.values]
    : undefined;
  const excluded = value.sourceCalendar?.operator === "is not";
  return {
    days: choice(value, "period", interactionDayRanges) ?? current.days,
    loggedBy: choice(value, "loggedBy", interactionLoggedBy) ?? current.loggedBy,
    kind: choice(value, "type", interactionKinds),
    origin: choice(value, "origin", interactionOrigins),
    repeat: value.frequency?.values[0] === "repeat",
    scope: choice(value, "scope", interactionScopes) ?? current.scope,
    sourceCalendars: {
      sourceCalendarEntityIds: excluded ? undefined : calValues,
      excludedSourceCalendarEntityIds: excluded ? calValues : undefined,
    },
    countOperator: countOperators.find((op) => op === value.count?.operator),
    count: value.count ? Number(value.count.values[0]) : undefined,
    countUntil: value.count?.operator === "between" ? Number(value.count.values[1]) : undefined,
  };
}

export function sameSourceCalendars(a?: InteractionCalendarFilter, b?: InteractionCalendarFilter) {
  return JSON.stringify(sourceCalendarClause(a)) === JSON.stringify(sourceCalendarClause(b));
}

export function useInteractionSearch() {
  const saved = useSearch({ from: "/_authenticated/_frame/_workspace/interactions/" });
  const fields = useInteractionFields();
  const params = interactionPreferences(saved, fields);
  const navigate = useNavigate({ from: "/interactions/" });
  const setParams = (next: Partial<typeof params>, replace = true) =>
    void navigate({ to: "/interactions", search: (prev) => ({ ...prev, ...next }), replace });
  const push = (next: Partial<typeof params>) => setParams(next, false);
  function listFilters(
    local: Partial<InteractionFilters>,
    update: (next: InteractionFilters) => void,
  ) {
    const current = { days: params.days, sourceCalendars: params, ...local };
    const value = interactionFilterValue(current);
    if (!fields.when) delete value.period;
    if (!fields.actor) delete value.loggedBy;
    return {
      value,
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
  return { params, setParams, push, listFilters, fields };
}

export type InteractionScopeFieldId = "scope";
const timelineModes: readonly ContactTimelineMode[] = ["linked", "participants"];

export function interactionScopeValue(
  mode: ContactTimelineMode,
): FilterValue<InteractionScopeFieldId> {
  return { scope: { operator: "is", values: [mode] } };
}

export function interactionScopeMode(
  value: FilterValue<InteractionScopeFieldId>,
  current: ContactTimelineMode,
): ContactTimelineMode {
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
  return {
    period: {
      organizationId,
      from: start.toISOString(),
      until: end.toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    } satisfies InteractionPeriod,
    dates,
  };
}
