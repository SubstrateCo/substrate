import type {
  InteractionTimelineCursor,
  InteractionTimeline as TimelineInput,
} from "@substrate/contracts/context/interactions";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import {
  loggedByField,
  originField,
  periodField,
  scopeField,
  typeField,
  useSourceCalendarField,
} from "../filters/interaction-filter-fields";
import {
  type InteractionLoggedBy,
  type InteractionScope,
  useInteractionSearch,
} from "../filters/interaction-filters";
import { OwnInteractionsNotice } from "../interaction-link";
import { InteractionTimelineRow } from "./interaction-timeline-row";
import { Pager, useCursorPages } from "@/components/data-table";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar } from "@/components/filters";
import { PageToolbar } from "@/components/layout/page-layout";
import { Card } from "@/components/ui/card";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { formatMonthYear } from "@/lib/format/date";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { interactionTimelineOptions } from "@/queries/context/interactions";
import { Activity } from "lucide-react";

export function InteractionTimeline({
  period,
  scope,
  loggedBy,
}: {
  period: TimelineInput;
  scope?: InteractionScope;
  loggedBy?: InteractionLoggedBy;
}) {
  const apps = useOrganizationApps();
  const calendarFields = useSourceCalendarField();
  const { params, setParams, push, listFilters } = useInteractionSearch();
  const search = params.search ?? "";
  const { kind, origin } = params;
  const debounced = useSearchDebounce(search, `${kind}:${origin}`);
  const input = { ...period, search: debounced.query, kind, origin };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageToolbar
        search={{
          label: "Search interactions",
          placeholder: "Search contacts or summaries",
          value: search,
          onChange: (value) => setParams({ search: value || undefined }),
        }}
        filters={
          <FilterBar
            aria-label="Interaction filters"
            fields={[
              periodField({ allTime: true }),
              ...(loggedBy ? [loggedByField] : []),
              typeField,
              originField({ calendar: apps.enabled("calendar") }),
              ...(scope ? [scopeField] : []),
              ...calendarFields,
            ]}
            {...listFilters({ loggedBy, kind, origin, scope }, ({ kind, origin }) =>
              setParams({ kind, origin }),
            )}
          />
        }
      />
      <TimelinePage
        input={input}
        filterKey={JSON.stringify(input)}
        pending={debounced.pending}
        onShowEveryone={loggedBy && (() => push({ loggedBy: "anyone" }))}
      />
    </div>
  );
}

function TimelinePage({
  input,
  filterKey,
  pending,
  onShowEveryone,
}: {
  input: TimelineInput;
  filterKey: string;
  pending: boolean;
  onShowEveryone?: () => void;
}) {
  const pages = useCursorPages<InteractionTimelineCursor>();
  const [previousKey, setPreviousKey] = useState(filterKey);
  if (previousKey !== filterKey) {
    setPreviousKey(filterKey);
    pages.reset();
  }
  const cursor = previousKey === filterKey ? pages.cursor : undefined;
  const apps = useOrganizationApps();
  const query = useQuery({
    ...interactionTimelineOptions({ ...input, ...cursor }),
    enabled: !pending,
    placeholderData: keepPreviousData,
  });
  const sources = useInteractionSources(
    input.organizationId,
    query.data?.items ?? [],
    apps.enabled("calendar"),
  );
  if (query.error)
    return <ErrorState title="Couldn’t load interactions" onRetry={() => void query.refetch()} />;
  if (!query.data) return <LoadingState label="Loading interactions" rows={5} />;
  const { items, nextCursor } = query.data;
  const filtered =
    input.search ||
    input.kind ||
    input.origin ||
    input.sourceCalendarEntityIds?.length ||
    input.excludedSourceCalendarEntityIds?.length;
  const empty =
    !filtered && input.loggedBy === "me" && onShowEveryone ? (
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
      <div className="grid min-h-0 flex-1 grid-rows-1">
        <Card size="sm">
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
      </div>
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
