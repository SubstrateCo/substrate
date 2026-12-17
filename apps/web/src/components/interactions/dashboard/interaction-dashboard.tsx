import {
  interactionKinds,
  type InteractionPeriod,
  type InteractionTimelineCursor,
} from "@substrate/contracts/context/interactions";

import { bandX, barY, defineChart, stack } from "@tanstack/charts";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { portal } from "@tanstack/charts/tooltip/portal";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo, useState } from "react";

import { interactionDay, type InteractionDays } from "../filters/interaction-filters";
import {
  InteractionRecordLink,
  OwnInteractionsNotice,
  ParticipantLinks,
} from "../interaction-link";
import {
  interactionOrigins,
  interactionTypes,
  participantNames,
  type InteractionActivity,
  type InteractionRow,
  type InteractionSources,
} from "../interaction-types";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import {
  AppTable,
  createAppColumnHelper,
  tableLink,
  useCursorPages,
} from "@/components/data-table";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Heading } from "@/components/ui/heading";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useChartInput } from "@/hooks/interaction/use-chart-input";
import { formatDayLabel, formatShortDate, parseDateOnly } from "@/lib/format/date";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import {
  interactionActivityOptions,
  interactionTimelineOptions,
} from "@/queries/context/interactions";
import { cn } from "cn";
import { Activity, ChevronLeft, ChevronRight } from "lucide-react";

export function InteractionDashboard({
  period,
  dates,
  days,
  onShowEveryone,
}: {
  period: InteractionPeriod;
  dates: string[];
  days: Exclude<InteractionDays, "all">;
  onShowEveryone: () => void;
}) {
  const [selectedDay, setSelectedDay] = useState<string>();
  const activity = useQuery(interactionActivityOptions(period));
  if (activity.error)
    return (
      <ErrorState
        title="Couldn’t load interaction activity"
        onRetry={() => void activity.refetch()}
      />
    );
  if (!activity.data) return <LoadingState label="Loading interaction activity" rows={4} />;
  const { summary } = activity.data;
  const latestActive =
    dates
      .filter((date) => activity.data.activity.some((row) => row.day === date && row.count > 0))
      .at(-1) ?? dates.at(-1)!;
  const day = selectedDay && dates.includes(selectedDay) ? selectedDay : latestActive;
  const minutes = Math.round(summary.recordedMinutes);
  const metrics = [
    {
      label: "Logged interactions",
      value: summary.total,
      hint: `${formatShortDate(period.from)} – ${formatShortDate(new Date(Date.parse(period.until) - 1))}`,
    },
    {
      label: "Contacts reached",
      value: summary.contacts,
      hint: "Distinct contacts in this period",
    },
    {
      label: "Meetings & calls",
      value: summary.meetingsAndCalls,
      hint: `${Math.floor(minutes / 60)}h ${minutes % 60}m with recorded duration`,
    },
    {
      label: "Published from messages",
      value: summary.published,
      hint: "Other records logged manually",
    },
  ];
  let empty = <ContentNotice title="No interactions in this period" icon={Activity} />;
  if (period.loggedBy === "me") empty = <OwnInteractionsNotice onShowEveryone={onShowEveryone} />;
  return (
    <div className="flex flex-1 flex-col gap-4 md:min-h-0">
      <dl
        aria-label="Interaction summary"
        className="grid shrink-0 grid-cols-2 gap-2 @3xl:grid-cols-4"
      >
        {metrics.map(({ label, value, hint }) => (
          <div
            key={label}
            className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2"
            title={hint}
          >
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-sm font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {summary.total === 0 ? (
        empty
      ) : (
        <>
          <InteractionChart
            counts={activity.data.activity}
            dates={dates}
            selectedDay={day}
            onSelectDay={setSelectedDay}
          />
          <section className="flex flex-col gap-3 md:min-h-0 md:flex-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Heading level={2}>Day’s interactions</Heading>
              <div className="-mr-2.5 flex shrink-0">
                <Button variant="link" size="sm" asChild>
                  <Link
                    to="/interactions"
                    search={{
                      workspaceId: period.organizationId,
                      section: "timeline",
                      days,
                      loggedBy: period.loggedBy === "me" ? "me" : "anyone",
                      sourceCalendarEntityIds: period.sourceCalendarEntityIds,
                      excludedSourceCalendarEntityIds: period.excludedSourceCalendarEntityIds,
                    }}
                  >
                    View timeline
                  </Link>
                </Button>
              </div>
            </div>
            <InteractionDay key={day} period={interactionDay(period, day)} />
          </section>
        </>
      )}
    </div>
  );
}

function activityChart(
  activity: InteractionActivity["activity"],
  dates: string[],
  selectedDay: string,
  tooltipOffset: number,
) {
  const rows = dates.flatMap((day) =>
    interactionKinds.map((kind) => ({
      day,
      type: interactionTypes[kind].label,
      count: activity.find((row) => row.day === day && row.kind === kind)?.count ?? 0,
    })),
  );
  return defineChart({
    theme: {
      foreground: "var(--muted-foreground)",
      muted: "var(--muted-foreground)",
      grid: "var(--border)",
      background: "var(--card)",
    },
    marks: [
      decorative(
        bandX([{ day: selectedDay }], {
          x: "day",
          fill: "var(--muted-foreground)",
          fillOpacity: 0.12,
        }),
      ),
      barY(rows, {
        x: "day",
        y: "count",
        color: "type",
        layout: stack({ order: interactionKinds.map((k) => interactionTypes[k].label) }),
        key: (row) => `${row.day}:${row.type}`,
      }),
    ],
    scales: {
      x: {
        scale: scaleBand<string>().domain(dates).padding(0.35),
        axis: {
          line: false,
          ticks: { size: 0, format: (value) => formatShortDate(parseDateOnly(value)!) },
          tickLabels: { fontSize: 11 },
        },
      },
      y: {
        scale: scaleLinear,
        nice: true,
        grid: { stroke: "var(--border)" },
        axis: {
          line: false,
          ticks: {
            size: 0,
            count: 4,
            format: (value) => (Number.isInteger(value) ? String(value) : ""),
          },
        },
      },
    },
    color: {
      domain: interactionKinds.map((k) => interactionTypes[k].label),
      range: interactionKinds.map((k) => interactionTypes[k].color),
    },
    focus: "group-x",
    maxFocusDistance: Number.POSITIVE_INFINITY,
    tooltip: {
      use: tooltip,
      portal,
      anchor: "group-center",
      placement: ["right", "left"],
      offset: tooltipOffset,
      sticky: false,
    },
  });
}

function InteractionChart({
  counts,
  dates,
  selectedDay,
  onSelectDay,
}: {
  counts: InteractionActivity["activity"];
  dates: string[];
  selectedDay: string;
  onSelectDay: (day: string) => void;
}) {
  const [tooltipOffset, setTooltipOffset] = useState(12);
  const chartInput = useChartInput();
  const selectedIndex = dates.indexOf(selectedDay);
  const selectedDate = parseDateOnly(selectedDay)!;
  const dateKey = dates.join(",");
  const definition = useMemo(
    () => activityChart(counts, dateKey.split(","), selectedDay, tooltipOffset),
    [counts, dateKey, selectedDay, tooltipOffset],
  );
  return (
    <div className="min-w-0 shrink-0">
      <Card size="sm" {...chartInput}>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>
                <Heading level={2} variant="inherit">
                  Activity by interaction type
                </Heading>
              </CardTitle>
              <CardDescription>
                Select a bar to see that day’s interactions · your local time
              </CardDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              <IconAction
                label="Previous day"
                disabled={selectedIndex <= 0}
                onClick={() => onSelectDay(dates[selectedIndex - 1]!)}
              >
                <ChevronLeft aria-hidden />
              </IconAction>
              <time
                dateTime={selectedDay}
                className="w-14 shrink-0 text-center tabular-nums"
                aria-label={`Selected day: ${formatDayLabel(selectedDate)}`}
                aria-live="polite"
              >
                {formatShortDate(selectedDate, selectedDate)}
              </time>
              <IconAction
                label="Next day"
                disabled={selectedIndex >= dates.length - 1}
                onClick={() => onSelectDay(dates[selectedIndex + 1]!)}
              >
                <ChevronRight aria-hidden />
              </IconAction>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Chart
            definition={definition}
            height={130}
            ariaLabel={`Daily interaction activity over ${dates.length} days`}
            ariaDescription="Use arrow keys to explore days, then Enter or Space to select a day."
            onSelect={(point) => {
              if (point) onSelectDay(point.datum.day);
            }}
            onRender={({ scene }) => setTooltipOffset(scene.scales.x!.bandwidth / 2 + 12)}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function InteractionDay({ period }: { period: InteractionPeriod }) {
  const pages = useCursorPages<InteractionTimelineCursor>();
  const query = useQuery({
    ...interactionTimelineOptions({ ...period, ...pages.cursor }),
    placeholderData: keepPreviousData,
  });
  const apps = useOrganizationApps();
  const sources = useInteractionSources(
    period.organizationId,
    query.data?.items ?? [],
    apps.enabled("calendar"),
  );
  const columns = useMemo(() => interactionColumns(sources), [sources]);
  if (query.error)
    return (
      <ErrorState
        title="Couldn’t load this day’s interactions"
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data) return <LoadingState label="Loading this day’s interactions" />;
  const { items, nextCursor } = query.data;
  return (
    <div
      className={cn(
        "overflow-y-auto md:min-h-0 md:flex-1",
        !items.length && pages.pageIndex === 0 && "flex flex-col",
      )}
    >
      <AppTable
        name="Day’s interactions"
        columns={columns}
        data={items}
        getRowId={(row) => row.entityId}
        pagination={{
          mode: "server",
          pageIndex: pages.pageIndex,
          pageSize: items.length,
          hasNextPage: Boolean(nextCursor),
          onPageChange: (pageIndex) => {
            if (pageIndex < pages.pageIndex) pages.previous();
            else if (nextCursor) pages.next(nextCursor);
          },
        }}
        fetching={query.isPlaceholderData}
        empty={{
          title: "No interactions on this day",
          icon: Activity,
        }}
      />
    </div>
  );
}

const column = createAppColumnHelper<InteractionRow>();

function interactionColumns(sources: InteractionSources) {
  return column.columns([
    column.accessor("occurredAt", {
      header: "Time",
      meta: { width: "fit" },
      cell: ({ row }) => (
        <span className="block truncate text-muted-foreground">
          <Timestamp value={row.original.occurredAt} format="time" />
        </span>
      ),
    }),
    column.accessor((row) => participantNames(row.participants), {
      id: "contacts",
      header: "Contacts",
      meta: { width: "fit" },
      cell: ({ row }) => (
        <span className="block truncate text-muted-foreground">
          <ParticipantLinks
            participants={row.original.participants}
            className="underline-offset-4 hover:underline"
          />
        </span>
      ),
    }),
    column.accessor("summary", {
      header: "Summary",
      meta: { width: "fill" },
      cell: ({ row }) => (
        <div className="w-0 min-w-full">
          <InteractionRecordLink
            entityId={row.original.entityId}
            className={tableLink}
            aria-label={`Open interaction: ${row.original.summary}`}
            title={row.original.summary}
          >
            {row.original.summary}
          </InteractionRecordLink>
          <MeetingSourceLink source={sources[row.original.entityId]} className="flex" />
        </div>
      ),
    }),
    column.accessor((row) => interactionTypes[row.kind].label, {
      id: "kind",
      header: "Type",
      meta: { width: "fit" },
      cell: ({ row }) => {
        const { icon: Icon, label, textClass } = interactionTypes[row.original.kind];
        return (
          <span className="flex min-w-0 items-center gap-1.5" title={label}>
            <Icon aria-hidden className={`size-4 shrink-0 ${textClass}`} />
            <span className="truncate">{label}</span>
          </span>
        );
      },
    }),
    column.accessor((row) => interactionOrigins[row.origin].short, {
      id: "origin",
      header: "Origin",
      meta: { width: "fit", hideBelow: "@3xl" },
      cell: ({ row }) => (
        <span
          className="block truncate text-muted-foreground"
          title={interactionOrigins[row.original.origin].long}
        >
          {interactionOrigins[row.original.origin].short}
        </span>
      ),
    }),
    column.accessor((row) => row.actor.displayName, {
      id: "loggedBy",
      header: "Logged by",
      meta: { width: "fit", hideBelow: "@4xl" },
      cell: ({ getValue }) => (
        <span className="block truncate text-muted-foreground" title={getValue()}>
          {getValue()}
        </span>
      ),
    }),
  ]);
}
