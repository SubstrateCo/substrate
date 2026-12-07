import {
  interactionDay,
  interactionWindow,
  type InteractionLoggedBy,
} from "@substrate/contracts/context/interaction-filters";
import {
  interactionKinds,
  type InteractionPeriod,
} from "@substrate/contracts/context/interactions";
import { formatDayLabel, formatShortDate, parseDateOnly } from "@substrate/contracts/format/date";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { InteractionRow } from "./interaction-row";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { interactionKindLabels } from "@/features/records/format";
import { recordRequests } from "@/features/records/requests";
import type { OnOpenRecord } from "@/features/records/types";
import { FilterBar } from "@/features/records/ui/filter-bar";
import { EmptyState, ErrorState, LoadingRows, ShowMoreButton } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { queryKeys, type QueryScope } from "@/queries/keys";
import { useTheme } from "@/theme/provider";
import { Activity, CalendarRange, UserRound } from "lucide-react-native";
import Svg, { G, Rect } from "react-native-svg";

type Days = "7" | "30";
const chartColors = {
  email: "chart-1",
  meeting: "chart-2",
  call: "chart-3",
  message: "chart-5",
  note: "chart-4",
  other: "chart-6",
} as const;

/**
 * The interactions dashboard, as the web phone layout: Period and Logged by filters, the four
 * summary numbers, a day chart by type, and the chosen day's interactions.
 */
export function InteractionDashboard({
  scope,
  onOpenRecord,
  onViewTimeline,
}: {
  scope: QueryScope;
  onOpenRecord: OnOpenRecord;
  onViewTimeline: () => void;
}) {
  const [days, setDays] = useState<Days>("30");
  const [loggedBy, setLoggedBy] = useState<InteractionLoggedBy>("me");
  const [selectedDay, setSelectedDay] = useState<string>();
  const { period: window, dates } = interactionWindow(scope.organizationId, Number(days));
  const period: InteractionPeriod = {
    ...window,
    loggedBy: loggedBy === "me" ? "me" : undefined,
  };
  const activity = useQuery({
    queryKey: queryKeys.list(scope, "interactions", { view: "activity", ...period }),
    queryFn: ({ signal }) => recordRequests.interactionActivity(period, { signal }),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const pull = usePullRefresh(() => activity.refetch());
  const filters = (
    <FilterBar
      label="Dashboard filters"
      fields={[
        {
          id: "period",
          label: "Period",
          icon: CalendarRange,
          required: true,
          options: [
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
          ],
        },
        {
          id: "loggedBy",
          label: "Logged by",
          icon: UserRound,
          required: true,
          options: [
            { value: "me", label: "Me" },
            { value: "anyone", label: "Anyone" },
          ],
        },
      ]}
      value={{ period: [days], loggedBy: [loggedBy] }}
      onChange={(next) => {
        const nextDays = next.period[0] === "7" ? "7" : "30";
        if (nextDays !== days) {
          setDays(nextDays);
          setSelectedDay(undefined);
        }
        setLoggedBy(next.loggedBy[0] === "anyone" ? "anyone" : "me");
      }}
    />
  );
  if (activity.error && !activity.data)
    return (
      <View className="flex-1">
        {filters}
        <ErrorState
          error={activity.error}
          noun="interaction activity"
          onRetry={() => void activity.refetch()}
        />
      </View>
    );
  if (!activity.data)
    return (
      <View className="flex-1">
        {filters}
        <LoadingRows rows={4} label="Loading interaction activity" />
      </View>
    );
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
      hint: `${formatShortDate(period.from)} - ${formatShortDate(new Date(Date.parse(period.until) - 1))}`,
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
  return (
    <ScrollView
      contentContainerClassName="gap-4 pb-6"
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      {filters}
      <View accessibilityLabel="Interaction summary" className="flex-row flex-wrap gap-2 px-4">
        {metrics.map(({ label, value, hint }) => (
          <View
            key={label}
            accessible
            accessibilityLabel={`${label}: ${value}. ${hint}`}
            className="min-h-14 flex-row items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2"
            style={{ width: "48.5%" }}
          >
            <Text className="flex-1 text-xs text-muted-foreground">{label}</Text>
            <Text className="text-sm font-medium tabular-nums">{value}</Text>
          </View>
        ))}
      </View>
      {summary.total === 0 ? (
        <NoInteractions mine={loggedBy === "me"} onShowEveryone={() => setLoggedBy("anyone")} />
      ) : (
        <>
          <DayChart
            counts={activity.data.activity}
            dates={dates}
            selectedDay={day}
            onSelectDay={setSelectedDay}
          />
          <View className="flex-row items-center justify-between px-4">
            <Text className="text-base font-semibold" accessibilityRole="header">
              Day&apos;s interactions
            </Text>
            <Button variant="link" size="sm" onPress={onViewTimeline}>
              <Text>View timeline</Text>
            </Button>
          </View>
          <DayInteractions
            key={day}
            scope={scope}
            period={interactionDay(period, day)}
            onOpenRecord={onOpenRecord}
          />
        </>
      )}
    </ScrollView>
  );
}

function NoInteractions({ mine, onShowEveryone }: { mine: boolean; onShowEveryone: () => void }) {
  if (!mine) return <EmptyState icon={Activity} title="No interactions in this period" />;
  return (
    <EmptyState
      icon={UserRound}
      title="You haven’t logged interactions in this period"
      description="Only interactions you logged are shown. Include your teammates’ interactions, or create one."
      action={
        <Button variant="outline" size="sm" onPress={onShowEveryone}>
          <Text>Show everyone’s interactions</Text>
        </Button>
      }
    />
  );
}

type ActivityRow = { day: string; kind: (typeof interactionKinds)[number]; count: number };

/** Stacked bars by interaction type, one per day. Tap a day to list its interactions. */
function DayChart({
  counts,
  dates,
  selectedDay,
  onSelectDay,
}: {
  counts: readonly ActivityRow[];
  dates: string[];
  selectedDay: string;
  onSelectDay: (day: string) => void;
}) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const height = 140;
  const totals = dates.map((date) =>
    counts.filter((row) => row.day === date).reduce((sum, row) => sum + row.count, 0),
  );
  const max = Math.max(1, ...totals);
  const slot = width / dates.length;
  const bar = Math.max(2, slot * 0.65);
  const selected = parseDateOnly(selectedDay);
  return (
    <View className="mx-4 gap-2 rounded-xl border border-border bg-card p-3">
      <View className="flex-row items-baseline justify-between">
        <Text className="text-sm font-medium">Interactions by day</Text>
        <Text className="text-xs text-muted-foreground">
          {selected ? formatDayLabel(selected) : ""}
        </Text>
      </View>
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ height }}>
        {width ? (
          <Svg width={width} height={height}>
            {dates.map((date, index) => {
              const x = index * slot;
              let top = height;
              return (
                <G key={date}>
                  {date === selectedDay ? (
                    <Rect
                      x={x}
                      y={0}
                      width={slot}
                      height={height}
                      fill={colors["muted-foreground"]}
                      opacity={0.12}
                    />
                  ) : null}
                  {interactionKinds.map((kind) => {
                    const count = counts.find(
                      (row) => row.day === date && row.kind === kind,
                    )?.count;
                    if (!count) return null;
                    const barHeight = (count / max) * (height - 4);
                    top -= barHeight;
                    return (
                      <Rect
                        key={kind}
                        x={x + (slot - bar) / 2}
                        y={top}
                        width={bar}
                        height={barHeight}
                        fill={colors[chartColors[kind]]}
                      />
                    );
                  })}
                </G>
              );
            })}
          </Svg>
        ) : null}
        <View className="absolute inset-0 flex-row">
          {dates.map((date, index) => (
            <Pressable
              key={date}
              pressScale={false}
              accessibilityRole="button"
              accessibilityLabel={`${formatShortDate(parseDateOnly(date)!)}: ${totals[index]} interactions`}
              accessibilityState={{ selected: date === selectedDay }}
              onPress={() => {
                haptic("selection");
                onSelectDay(date);
              }}
              className="flex-1"
            />
          ))}
        </View>
      </View>
      <View className="flex-row justify-between">
        <Text className="text-[11px] text-muted-foreground">
          {formatShortDate(parseDateOnly(dates[0]!)!)}
        </Text>
        <Text className="text-[11px] text-muted-foreground">
          {formatShortDate(parseDateOnly(dates.at(-1)!)!)}
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-x-3 gap-y-1">
        {interactionKinds.map((kind) => (
          <View key={kind} className="flex-row items-center gap-1">
            <View
              className="size-2 rounded-sm"
              style={{ backgroundColor: colors[chartColors[kind]] }}
            />
            <Text className="text-[11px] text-muted-foreground">{interactionKindLabels[kind]}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function firstCursor(): { beforeOccurredAt: string; beforeEntityId: string } | undefined {
  return undefined;
}

function DayInteractions({
  scope,
  period,
  onOpenRecord,
}: {
  scope: QueryScope;
  period: InteractionPeriod;
  onOpenRecord: OnOpenRecord;
}) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.list(scope, "interactions", { view: "day", ...period }),
    initialPageParam: firstCursor(),
    queryFn: ({ signal, pageParam }) =>
      recordRequests.interactionTimeline({ ...period, ...pageParam }, { signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
  if (query.isPending) return <LoadingRows rows={2} label="Loading the day's interactions" />;
  if (query.error && !query.data)
    return (
      <ErrorState
        compact
        error={query.error}
        noun="the day's interactions"
        onRetry={() => void query.refetch()}
      />
    );
  const rows = query.data.pages.flatMap((page) => page.items);
  return (
    <View className="border-t border-border">
      {rows.length ? (
        rows.map((row) => (
          <InteractionRow
            key={row.entityId}
            interaction={row}
            showContact
            onPress={() => onOpenRecord({ kind: "interaction", id: row.entityId })}
          />
        ))
      ) : (
        <Text className="px-4 py-3 text-sm text-muted-foreground">No interactions on this day</Text>
      )}
      <ShowMoreButton query={query} label="Show more" />
    </View>
  );
}
