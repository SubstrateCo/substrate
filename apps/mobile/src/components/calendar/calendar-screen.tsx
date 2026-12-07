import type { CalendarEventSummary } from "@substrate/contracts/calendar";
import { isCalendarAccessRequired } from "@substrate/contracts/calendar/access";
import {
  addDays,
  eventRange,
  groupEventsByDay,
  shiftAnchor,
  startOfDay,
  viewAnchor,
  visibleDays,
  type CalendarViewMode,
} from "@substrate/contracts/calendar/view/days";
import { groupCalendarsByAccount } from "@substrate/contracts/calendar/view/groups";
import { calendarHealth } from "@substrate/contracts/calendar/view/health";
import { visibleCalendarEvents } from "@substrate/contracts/calendar/view/shared-meetings";
import { formatDateOnly, formatDateRange, formatMonthYear } from "@substrate/contracts/format/date";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { CalendarAgenda } from "./views/calendar-agenda";
import { CalendarFilterSheet } from "./views/calendar-filter-sheet";
import { CalendarMonth } from "./views/calendar-month";
import { CalendarDay, WeekDayStrip } from "./views/calendar-week";
import { SwipePager } from "./views/swipe-pager";
import { usePullRefresh } from "@/components/agent-work/pull-refresh";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useNow } from "@/features/agent-work/use-now";
import { calendarView } from "@/features/calendar/preferences";
import { calendarQueries } from "@/features/calendar/queries";
import { useDevicePreference } from "@/features/preferences/device-preference";
import { PickerSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Settings,
  TriangleAlert,
} from "lucide-react-native";

const viewOptions = [
  { value: "agenda", label: "Agenda" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
] as const;

/**
 * The calendar section as the web phone layout has it: the section bar, the period toolbar, and
 * the agenda, one day of the week, or the month. A swipe moves between days in the week and
 * between periods elsewhere; pull to refresh reloads the calendars and their events.
 */
export function CalendarScreen({
  scope,
  onOpenEvent,
  onOpenSettings,
}: {
  scope: QueryScope;
  onOpenEvent: (event: CalendarEventSummary) => void;
  onOpenSettings: () => void;
}) {
  const view = useDevicePreference(calendarView);
  const [date, setDate] = useState<string | undefined>();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [filtering, setFiltering] = useState(false);
  const [choosingView, setChoosingView] = useState(false);
  const now = useNow(true, 60_000);
  const anchor = viewAnchor(date, new Date(now));
  const days = visibleDays(view, anchor);
  // Weeks start on Sunday, so a day's weekday is its column; the week opens on today.
  const [weekday, setWeekday] = useState(() => new Date(now).getDay());
  const settings = useQuery(calendarQueries.settings(scope));
  const events = useQuery({
    ...calendarQueries.events(scope, eventRange(days)),
    placeholderData: keepPreviousData,
  });
  const refresh = usePullRefresh(() => Promise.all([settings.refetch(), events.refetch()]));
  const groups = settings.data ? groupCalendarsByAccount(settings.data) : [];
  const accessRequired = isCalendarAccessRequired(events.error);
  const visible = visibleCalendarEvents(events.data ?? [], hidden, groups);
  const today = startOfDay(new Date(now));
  const showsToday = days.some((day) => day.getTime() === today.getTime());
  const health = calendarHealth(settings.data, accessRequired);
  const unit = view === "agenda" ? "two weeks" : view;
  const title =
    view === "agenda"
      ? formatDateRange(days[0]!, days.at(-1)!, now)
      : formatMonthYear(view === "week" ? days[3]! : anchor);

  const page = `${view}:${formatDateOnly(days[0]!)}:${view === "week" ? weekday : ""}`;
  const shift = (direction: 1 | -1) => setDate(shiftAnchor(view, anchor, direction));
  /** A swipe in the week moves one day, and into the next week past its ends. */
  const swipe = (direction: 1 | -1) => {
    if (view !== "week") return shift(direction);
    const next = weekday + direction;
    if (next >= 0 && next < 7) return setWeekday(next);
    setDate(formatDateOnly(addDays(days[weekday]!, direction)));
    setWeekday(direction > 0 ? 0 : 6);
  };
  const goToday = () => {
    haptic("selection");
    setDate(undefined);
    setWeekday(today.getDay());
  };

  let body: ReactNode;
  if ((settings.error && !settings.data) || (events.error && !accessRequired))
    body = (
      <ErrorState
        error={settings.error ?? events.error}
        noun="your calendar"
        onRetry={() => {
          void settings.refetch();
          void events.refetch();
        }}
      />
    );
  else if (!settings.data || (!events.data && !accessRequired))
    body = <LoadingRows rows={5} label="Loading events" />;
  else if (groups.length === 0)
    body = (
      <EmptyState
        icon={CalendarDays}
        title="No calendars connected"
        description="Calendars sync read-only."
        action={
          <Button onPress={onOpenSettings}>
            <Icon as={Plus} className="size-4 text-primary-foreground" />
            <Text>Connect a calendar</Text>
          </Button>
        }
      />
    );
  else if (view === "week")
    body = (
      <SwipePager page={page} onStep={swipe}>
        <CalendarDay
          day={days[weekday]!}
          events={visible}
          now={now}
          onOpen={onOpenEvent}
          refreshControl={refresh}
        />
      </SwipePager>
    );
  else {
    const agendaDays = groupEventsByDay(visible, days, showsToday ? today : undefined);
    let content = (
      <EmptyState
        icon={CalendarDays}
        title="Nothing scheduled"
        description="Hidden calendars are not shown."
      />
    );
    if (view === "month")
      content = (
        <CalendarMonth
          key={formatDateOnly(days[0]!)}
          days={days}
          events={visible}
          now={now}
          onOpen={onOpenEvent}
        />
      );
    else if (agendaDays.length)
      content = <CalendarAgenda days={agendaDays} now={now} onOpen={onOpenEvent} />;
    body = (
      <SwipePager page={page} onStep={swipe}>
        <ScrollView refreshControl={refresh} contentContainerClassName="pb-8">
          {content}
        </ScrollView>
      </SwipePager>
    );
  }

  return (
    <View className="flex-1" testID="calendar-screen">
      <View className="h-12 flex-row items-center gap-1 border-b border-border pl-4 pr-1">
        <Text
          className="flex-1 text-sm font-medium"
          numberOfLines={1}
          accessibilityRole="header"
        >
          Calendar
        </Text>
        {groups.length > 0 ? (
          <Button variant="ghost" size="sm" onPress={() => setFiltering(true)}>
            <Text>Calendars</Text>
            <Icon as={ChevronDown} className="size-4 text-foreground" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="Calendar settings"
          onPress={onOpenSettings}
        >
          <Icon as={Settings} className="size-5 text-foreground" />
        </Button>
      </View>
      <View className="min-h-12 flex-row flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Text className="min-w-0 flex-1 text-sm font-medium" numberOfLines={1}>
          {title}
        </Text>
        {health ? (
          <Button
            variant="outline"
            size="sm"
            accessibilityHint={health.message}
            onPress={onOpenSettings}
          >
            <Icon as={TriangleAlert} className="size-4 text-warning" />
            <Text>{health.action}</Text>
          </Button>
        ) : null}
        {/* A phone shows Today only when it can move, so the range and its controls share a row. */}
        {!showsToday ? (
          <Button variant="outline" size="sm" onPress={goToday}>
            <Text>Today</Text>
          </Button>
        ) : null}
        <View accessibilityLabel="Change period" className="flex-row gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={`Previous ${unit}`}
            onPress={() => shift(-1)}
          >
            <Icon as={ChevronLeft} className="size-5 text-foreground" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={`Next ${unit}`}
            onPress={() => shift(1)}
          >
            <Icon as={ChevronRight} className="size-5 text-foreground" />
          </Button>
        </View>
        <Button
          variant="outline"
          size="sm"
          accessibilityLabel={`Calendar view: ${viewOptions.find((item) => item.value === view)?.label}`}
          onPress={() => setChoosingView(true)}
        >
          <Text>{viewOptions.find((item) => item.value === view)?.label}</Text>
          <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
        </Button>
      </View>
      {view === "week" && groups.length > 0 ? (
        <WeekDayStrip days={days} weekday={weekday} now={now} onSelect={setWeekday} />
      ) : null}
      <View className="flex-1">{body}</View>
      {filtering ? (
        <CalendarFilterSheet
          groups={groups}
          hidden={hidden}
          onToggle={(id, show) => {
            const next = new Set(hidden);
            if (show) next.delete(id);
            else next.add(id);
            setHidden(next);
          }}
          onClose={() => setFiltering(false)}
        />
      ) : null}
      {choosingView ? (
        <PickerSheet<CalendarViewMode>
          title="Calendar view"
          choices={viewOptions.map((option) => ({ value: option.value, label: option.label }))}
          value={view}
          onSelect={(next) => {
            calendarView.write(next);
            if (date) setDate(formatDateOnly(anchor));
            if (next === "week") setWeekday(anchor.getDay());
          }}
          onClose={() => setChoosingView(false)}
        />
      ) : null}
    </View>
  );
}
