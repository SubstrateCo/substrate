import {
  interactionFiltersFrom,
  interactionFilterValue,
  type InteractionDays,
  type InteractionFilters,
  type InteractionLoggedBy,
  type InteractionOrigin,
  type InteractionScope,
  sameSourceCalendars,
  type SourceCalendarFilter,
  sourceCalendarsOf,
} from "@substrate/contracts/context/interaction-filters";
import type {
  InteractionKind,
  InteractionTimeline as TimelineInput,
} from "@substrate/contracts/context/interactions";
import { formatMonthYear } from "@substrate/contracts/format/date";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import {
  loggedByField,
  originField,
  periodField,
  scopeField,
  typeField,
  useSourceCalendarField,
} from "../filters/interaction-filter-fields";
import { useInteractionSearch } from "../filters/interaction-filters";
import { OwnInteractionsNotice } from "../interaction-link";
import { InteractionTimelineRow } from "./interaction-timeline-row";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar } from "@/components/filters";
import { PageToolbar } from "@/components/layout/page-layout";
import { Pager, useCursorPages } from "@/components/table";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { interactionTimelineOptions } from "@/queries/context/interactions";
import { Activity } from "lucide-react";

type Cursor = Pick<TimelineInput, "beforeOccurredAt" | "beforeEntityId">;

export function InteractionTimeline({
  period,
  days,
  onDaysChange,
  scope,
  onScopeChange,
  loggedBy,
  onLoggedByChange,
  onSourceCalendarChange,
}: {
  period: TimelineInput;
  days: InteractionDays;
  onDaysChange: (days: InteractionDays) => void;
  scope?: InteractionScope;
  onScopeChange?: (scope: InteractionScope) => void;
  loggedBy?: InteractionLoggedBy;
  onLoggedByChange?: (loggedBy: InteractionLoggedBy) => void;
  onSourceCalendarChange?: (value: SourceCalendarFilter) => void;
}) {
  const apps = useOrganizationApps();
  const calendarFields = useSourceCalendarField();
  const [params, setParams] = useInteractionSearch();
  const search = params.search ?? "";
  const { kind, origin } = params;
  const debounced = useSearchDebounce(search, `${kind}:${origin}`);
  const filters: InteractionFilters = {
    days,
    loggedBy,
    kind,
    origin,
    scope,
    sourceCalendars: sourceCalendarsOf(period),
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageToolbar>
        <Input
          type="search"
          aria-label="Search interactions"
          placeholder="Search contacts or summaries"
          className="w-72 max-w-full"
          value={search}
          maxLength={200}
          onChange={(e) => setParams({ search: e.target.value || undefined })}
        />
        <FilterBar
          aria-label="Interaction filters"
          fields={[
            periodField({ allTime: true }),
            ...(loggedBy ? [loggedByField] : []),
            typeField,
            originField({ calendar: apps.enabled("calendar") }),
            ...(scope ? [scopeField] : []),
            ...(onSourceCalendarChange ? calendarFields : []),
          ]}
          value={interactionFilterValue(filters)}
          onValueChange={(value) => {
            const next = interactionFiltersFrom(value, filters);
            setParams({ kind: next.kind, origin: next.origin });
            if (next.sourceCalendars && !sameSourceCalendars(next.sourceCalendars, period))
              onSourceCalendarChange?.(next.sourceCalendars);
            if (next.days !== days) onDaysChange(next.days);
            if (next.scope && next.scope !== scope) onScopeChange?.(next.scope);
            if (next.loggedBy && next.loggedBy !== loggedBy) onLoggedByChange?.(next.loggedBy);
          }}
        />
      </PageToolbar>
      <TimelinePage
        key={JSON.stringify([period, debounced.query, kind, origin])}
        period={period}
        search={debounced.query}
        kind={kind}
        origin={origin}
        pending={debounced.pending}
        onShowEveryone={onLoggedByChange && (() => onLoggedByChange("anyone"))}
      />
    </div>
  );
}

function TimelinePage({
  period,
  search,
  kind,
  origin,
  pending,
  onShowEveryone,
}: {
  period: TimelineInput;
  search: string;
  kind?: InteractionKind;
  origin?: InteractionOrigin;
  pending: boolean;
  onShowEveryone?: () => void;
}) {
  const pages = useCursorPages<Cursor>();
  const input: TimelineInput = { ...period, search, kind, origin, ...pages.cursor };
  const apps = useOrganizationApps();
  const query = useQuery({
    ...interactionTimelineOptions(input),
    enabled: !pending,
    placeholderData: keepPreviousData,
  });
  const sources = useInteractionSources(
    period.organizationId,
    query.data?.items ?? [],
    apps.enabled("calendar"),
  );
  if (query.error)
    return <ErrorState title="Couldn’t load interactions" onRetry={() => void query.refetch()} />;
  if (!query.data) return <LoadingState label="Loading interactions" rows={5} />;
  const { items, nextCursor } = query.data;
  const filtered =
    search ||
    kind ||
    origin ||
    period.sourceCalendarEntityIds?.length ||
    period.excludedSourceCalendarEntityIds?.length;
  const empty =
    !filtered && period.loggedBy === "me" && onShowEveryone ? (
      <OwnInteractionsNotice onShowEveryone={onShowEveryone} />
    ) : (
      <ContentNotice
        title={filtered ? "No matching interactions" : "No interactions in this period"}
        icon={Activity}
        description={
          filtered
            ? "Try another search or filter."
            : "Interactions logged on contacts or published from messages will appear here."
        }
      />
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Card size="sm" className="min-h-0 flex-1">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {items.length ? (
            <ol aria-label="Interactions">
              {items.map((row, index) => {
                const month = formatMonthYear(row.occurredAt);
                const sameMonth =
                  index > 0 && formatMonthYear(items[index - 1].occurredAt) === month;
                return (
                  <InteractionTimelineRow
                    key={row.entityId}
                    row={row}
                    source={sources[row.entityId]}
                    month={sameMonth ? undefined : month}
                    first={index === 0}
                  />
                );
              })}
            </ol>
          ) : (
            empty
          )}
        </div>
      </Card>
      {(pages.pageIndex > 0 || nextCursor) && (
        <Pager
          name="Interactions"
          pageIndex={pages.pageIndex}
          pageCount={-1}
          canPrevious={pages.pageIndex > 0}
          canNext={Boolean(nextCursor)}
          onPageChange={(pageIndex) => {
            if (pageIndex < pages.pageIndex) pages.previous();
            else if (nextCursor) pages.next(nextCursor);
          }}
        />
      )}
    </div>
  );
}
