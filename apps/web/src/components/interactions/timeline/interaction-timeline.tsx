import type {
  InteractionTimelineCursor,
  InteractionTimeline as TimelineInput,
} from "@substrate/contracts/context/interactions";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { Fragment } from "react";

import {
  loggedByField,
  originField,
  periodField,
  scopeField,
  typeField,
  useSourceCalendarField,
} from "../filters/interaction-filter-fields";
import {
  useInteractionSearch,
  type InteractionLoggedBy,
  type InteractionScope,
} from "../filters/interaction-filters";
import type { InteractionFields } from "../interaction-availability";
import {
  InteractionRecordLink,
  OwnInteractionsNotice,
  ParticipantLinks,
} from "../interaction-link";
import { interactionOrigins, interactionTypes, type InteractionRow } from "../interaction-types";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import { Pager, useCursorPages } from "@/components/data-table";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar } from "@/components/filters";
import { PageToolbar } from "@/components/layout/page-layout";
import { Timestamp } from "@/components/time/timestamp";
import { Card } from "@/components/ui/card";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { formatMonthYear } from "@/lib/format/date";
import { resourceState } from "@/lib/resource-state";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { interactionTimelineOptions } from "@/queries/context/interactions";
import { cn } from "cn";
import { Activity } from "lucide-react";

function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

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
  const { params, setParams, push, listFilters, fields } = useInteractionSearch();
  const search = params.search ?? "";
  const { kind, origin } = params;
  const debounced = useSearchDebounce(search, `${kind}:${origin}`);
  const input = { ...period, search: debounced.query, kind, origin };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageToolbar
        search={{
          label: "Search interactions",
          placeholder: fields.summary ? "Search contacts or summaries" : "Search contacts",
          value: search,
          onChange: (value) => setParams({ search: value || undefined }),
        }}
        filters={
          <FilterBar
            aria-label="Interaction filters"
            fields={[
              ...(fields.when ? [periodField({ allTime: true })] : []),
              ...(fields.actor && loggedBy ? [loggedByField] : []),
              ...(fields.kind ? [typeField] : []),
              ...(fields.origin ? [originField({ calendar: apps.enabled("calendar") })] : []),
              ...(scope ? [scopeField] : []),
              ...calendarFields,
            ]}
            {...listFilters({ loggedBy, kind, origin, scope }, ({ kind, origin }) =>
              setParams({ ...(fields.kind && { kind }), ...(fields.origin && { origin }) }),
            )}
          />
        }
      />
      <TimelinePage
        fields={fields}
        input={input}
        filterKey={JSON.stringify(input)}
        pending={debounced.pending}
        onShowEveryone={fields.actor && loggedBy ? () => push({ loggedBy: "anyone" }) : undefined}
      />
    </div>
  );
}

function TimelinePage({
  fields,
  input,
  filterKey,
  pending,
  onShowEveryone,
}: {
  fields: InteractionFields;
  input: TimelineInput;
  filterKey: string;
  pending: boolean;
  onShowEveryone?: () => void;
}) {
  const pages = useCursorPages<InteractionTimelineCursor>(filterKey);
  const apps = useOrganizationApps();
  const query = useQuery({
    ...interactionTimelineOptions({ ...input, ...pages.cursor }),
    enabled: !pending,
    placeholderData: keepPreviousData,
  });
  const sources = useInteractionSources(
    input.organizationId,
    query.data?.items ?? [],
    apps.enabled("calendar"),
  );
  const filtered = Boolean(
    input.search ||
    input.kind ||
    input.origin ||
    input.sourceCalendarEntityIds?.length ||
    input.excludedSourceCalendarEntityIds?.length,
  );
  return (
    <ResourceBoundary
      state={resourceState(query)}
      name="interactions"
      loading={<LoadingState label="Loading interactions" rows={5} />}
      onRetry={() => void query.refetch()}
    >
      {({ items, nextCursor }) => {
        const pager = pages.pager("Interactions", nextCursor);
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
                        const month = fields.when ? formatMonthYear(row.occurredAt) : undefined;
                        const sameMonth =
                          fields.when &&
                          index > 0 &&
                          formatMonthYear(items[index - 1].occurredAt) === month;
                        return (
                          <TimelineRow
                            fields={fields}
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
            {pager && <Pager {...pager} />}
          </div>
        );
      }}
    </ResourceBoundary>
  );
}

function TimelineRow({
  fields,
  row,
  source,
  month,
  first,
}: {
  fields: InteractionFields;
  row: InteractionRow;
  source: ReturnType<typeof useInteractionSources>[string] | undefined;
  month: string | undefined;
  first: boolean;
}) {
  const { icon: Icon, label, textClass } = interactionTypes[fields.kind ? row.kind : "other"];
  const summary = fields.summary ? row.summary : "Interaction";
  const minutes =
    fields.duration && row.endedAt
      ? Math.round((Date.parse(row.endedAt) - Date.parse(row.occurredAt)) / 60000)
      : null;
  const details = [
    <ParticipantLinks
      key="participants"
      participants={row.participants}
      className="font-medium text-foreground underline-offset-4 hover:underline"
    />,
    ...(minutes === null ? [] : [<span key="minutes">{formatMinutes(minutes)}</span>]),
    ...(fields.actor ? [<span key="actor">Logged by {row.actor.displayName}</span>] : []),
    ...(!fields.origin || source || row.origin === "manual"
      ? []
      : [<Tag key="origin">{interactionOrigins[row.origin].tag}</Tag>]),
  ];
  return (
    <li className={cn(month ? !first && "mt-4" : "border-t")}>
      {month && (
        <div className="px-3 py-2">
          <Heading level={3} variant="label">
            {month}
          </Heading>
        </div>
      )}
      <Item alignment="start">
        <ItemMedia>
          <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
            <Icon aria-hidden className={cn("size-4", textClass)} />
            {fields.kind && <span className="sr-only">{label}</span>}
          </span>
        </ItemMedia>
        <ItemContent>
          <div className="flex min-w-0 items-baseline gap-4">
            <InteractionRecordLink
              entityId={row.entityId}
              className="line-clamp-2 min-w-0 flex-1 font-medium wrap-anywhere underline-offset-4 hover:underline"
              aria-label={`Open interaction: ${summary}`}
            >
              {summary}
            </InteractionRecordLink>
            {fields.when && (
              <Timestamp
                value={row.occurredAt}
                format="datetime"
                className="shrink-0 text-xs text-muted-foreground"
              />
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {details.map((detail, index) => (
              <Fragment key={detail.key}>
                {index > 0 && <span aria-hidden>·</span>}
                {detail}
              </Fragment>
            ))}
          </div>
          <MeetingSourceLink source={source} className="max-w-full" />
        </ItemContent>
      </Item>
    </li>
  );
}
