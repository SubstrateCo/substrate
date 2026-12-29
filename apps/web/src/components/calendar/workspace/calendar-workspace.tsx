import type { CalendarEventSummary, CalendarSettingsView } from "@substrate/contracts/calendar";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, linkOptions, useNavigate } from "@tanstack/react-router";

import { useId, useState, type ComponentProps, type ReactNode } from "react";

import { CalendarColorDot } from "../calendar-color";
import { CalendarEventPanel } from "../event/calendar-event-panel";
import { CalendarSettings } from "../settings/calendar-settings";
import { CalendarAgenda } from "./calendar-agenda";
import { CalendarDaySchedule } from "./calendar-day-schedule";
import {
  hiddenCalendarsFrom,
  listedCalendarIds,
  visibleCalendarsValue,
  type CalendarFilterFieldId,
} from "./calendar-filter-value";
import { CalendarMonth } from "./calendar-month";
import type { CalendarSection } from "./calendar-sections";
import { CalendarWeek } from "./calendar-week";
import { ScheduleStrip } from "./schedule-strip";
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar, type FilterField } from "@/components/filters";
import {
  PageBody,
  PageContent,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageToolbar,
} from "@/components/layout/page-layout";
import { BackLink, PageHeader } from "@/components/layout/page-layout/page-header";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Pressable } from "@/components/ui/pressable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { ChangeClock } from "@/hooks/timing/use-change-clock";
import {
  eventRange,
  eventSpan,
  shiftAnchor,
  startOfDay,
  viewAnchor,
  visibleDays,
  type CalendarViewMode,
} from "@/lib/calendar/events/days";
import { collapseSharedMeetings } from "@/lib/calendar/events/shared-meetings";
import { groupCalendarsByAccount, type CalendarGroup } from "@/lib/calendar/groups";
import { calendarHealth, type CalendarHealth } from "@/lib/calendar/health";
import { calendarSyncHint } from "@/lib/calendar/labels";
import { preferences } from "@/lib/device-preferences";
import { formatDateOnly, formatDateRange, formatMonthYear, isSameDay } from "@/lib/format/date";
import type { ResourceState } from "@/lib/resource-state";
import { calendarEventsOptions, calendarSettingsOptions } from "@/queries/calendar/options";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Settings,
  TriangleAlert,
} from "lucide-react";

const viewOptions = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "agenda", label: "Agenda" },
] as const;

const steps = [
  { label: "Previous", direction: -1, icon: ChevronLeft },
  { label: "Next", direction: 1, icon: ChevronRight },
] as const;

function calendarFilterFields(
  groups: readonly CalendarGroup[],
  hidden: ReadonlySet<string>,
): FilterField<CalendarFilterFieldId>[] {
  const ids = listedCalendarIds(groups);
  const allHidden = ids.every((id) => hidden.has(id));
  return [
    {
      id: "calendar",
      label: "Calendar",
      icon: CalendarDays,
      kind: "option",
      multiple: true,
      checks: allHidden ? "unchosen" : "chosen",
      emptyClause: allHidden ? undefined : { operator: "is not", values: ids },
      operators: ["is", "is not"],
      pluralLabel: "calendars",
      options: groups.flatMap((group) =>
        group.calendars.map((calendar) => ({
          value: calendar.entityId,
          label: calendar.name,
          detail: calendarSyncHint(calendar)?.label,
          icon: <CalendarColorDot color={calendar.color} />,
          group: group.label,
        })),
      ),
    },
  ];
}

type CalendarEventOptions = {
  view?: CalendarViewMode;
  date?: string;
  eventId?: string;
  hidden?: readonly string[];
};

export function CalendarWorkspace({
  section = "calendar",
  link,
  ...props
}: CalendarEventOptions & { section?: CalendarSection; link?: GoogleLinkOutcome }) {
  if (section === "settings")
    return (
      <PageContent data-calendar-canvas="">
        <CalendarSettings
          link={link}
          actions={
            <BackLink>
              <Link
                from="/calendar/"
                to="/calendar"
                search={(previous) => ({ ...previous, section: undefined, link: undefined })}
              >
                Back to calendar
              </Link>
            </BackLink>
          }
        />
      </PageContent>
    );
  return <CalendarEvents {...props} />;
}

function SettingsLink({ children, ...props }: Omit<ComponentProps<typeof Button>, "asChild">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Button {...props} asChild>
      <Link
        from="/calendar/"
        to="/calendar"
        search={(previous) => ({
          ...previous,
          workspaceId: organizationId,
          section: "settings",
          eventId: undefined,
        })}
      >
        {children}
      </Link>
    </Button>
  );
}

function CalendarHealthChip({ health, mobile }: { health: CalendarHealth; mobile: boolean }) {
  const id = useId();
  return (
    <>
      <span id={id} className="sr-only">
        {health.message}
      </span>
      <ActionTooltip label={health.message}>
        <SettingsLink variant="outline" size={mobile ? "selection" : "sm"} aria-describedby={id}>
          <TriangleAlert aria-hidden className="text-warning" />
          {health.action}
        </SettingsLink>
      </ActionTooltip>
    </>
  );
}

function calendarResourceState(
  settings: { data?: CalendarSettingsView; error: Error | null },
  events: { data?: CalendarEventSummary[]; error: Error | null },
  accessRequired: boolean,
): ResourceState<CalendarSettingsView> {
  const error =
    (settings.error && !settings.data ? settings.error : null) ??
    (events.error && !accessRequired ? events.error : null);
  if (error) return { status: "error", data: undefined, error };
  if (!settings.data || (!events.data && !accessRequired))
    return { status: "loading", data: undefined, error: null };
  return { status: "ready", data: settings.data, error: null };
}

function calendarPeriod(view: CalendarViewMode, anchor: Date, mobile: boolean) {
  const days = visibleDays(view, anchor);
  if (!mobile || (view !== "agenda" && view !== "day"))
    return { days, period: view, range: eventRange(days) };
  const strip = visibleDays("week", anchor);
  if (view === "day") return { days, strip, period: view, range: eventRange(strip) } as const;
  return { days, strip, period: "week" as const, range: eventRange([strip[0]!, days.at(-1)!]) };
}

function useCalendarNavigation(
  { view: requestedView, date, hidden: hiddenIds }: CalendarEventOptions,
  now: number,
) {
  const navigate = useNavigate({ from: "/calendar/" });
  const mobile = !useMinWidth("md");
  const view = requestedView ?? preferences.calendarView.read() ?? (mobile ? "agenda" : "week");
  const hidden: ReadonlySet<string> = new Set(hiddenIds);
  const search = (next: { view?: CalendarViewMode; date?: string; hidden?: string[] }) =>
    void navigate({
      to: "/calendar",
      search: (previous) => ({ ...previous, ...next }),
      replace: "hidden" in next,
      resetScroll: false,
    });
  const setHidden = (next: ReadonlySet<string>) =>
    search({ hidden: next.size ? [...next] : undefined });
  const anchor = viewAnchor(date, new Date(now));
  const pick = (day: Date) => search({ date: formatDateOnly(day) });
  const changeView = (value: string) => {
    const option = viewOptions.find((item) => item.value === value);
    if (!option || option.value === view) return;
    preferences.calendarView.write(option.value);
    search({ view: option.value, date: date ? formatDateOnly(anchor) : undefined });
  };
  return {
    mobile,
    view,
    anchor,
    ...calendarPeriod(view, anchor, mobile),
    hidden,
    setHidden,
    pick,
    changeView,
    search,
  };
}

function useCalendarEvents(
  organizationId: string,
  { range, hidden }: ReturnType<typeof useCalendarNavigation>,
) {
  const settings = useQuery(calendarSettingsOptions(organizationId));
  const events = useQuery({
    ...calendarEventsOptions(organizationId, range),
    placeholderData: keepPreviousData,
  });
  const calendarGroups = settings.data ? groupCalendarsByAccount(settings.data) : [];
  const hasCalendars = calendarGroups.length > 0;
  const accessRequired = isCalendarAccessRequired(events.error);
  const calendarState = calendarResourceState(settings, events, accessRequired);
  const retry = () => {
    void settings.refetch();
    void events.refetch();
  };
  const primaryIds = new Set<string>();
  for (const group of calendarGroups)
    for (const calendar of group.calendars)
      if (calendar.isPrimary) primaryIds.add(calendar.entityId);
  const visible = collapseSharedMeetings(
    (events.data ?? []).filter((event) => !hidden.has(event.calendarEntityId)),
    primaryIds,
  );
  const health = calendarHealth(settings.data, accessRequired);
  const noCalendars = !!settings.data && !hasCalendars;
  const scheduleState = events.isPlaceholderData
    ? { status: "loading" as const, data: undefined, error: null }
    : calendarState;
  return {
    visible,
    calendarGroups,
    hasCalendars,
    noCalendars,
    accessRequired,
    calendarState,
    scheduleState,
    retry,
    health,
  };
}

function CalendarEvents(options: CalendarEventOptions) {
  const { date, eventId } = options;
  const { organizationId } = useWorkspaceScope();
  const dismiss = usePanelReturn();
  const [now, setNow] = useState(Date.now);
  const navigation = useCalendarNavigation(options, now);
  const { mobile, view, anchor, days, strip, pick, changeView, search } = navigation;
  const calendars = useCalendarEvents(organizationId, navigation);
  const {
    visible,
    hasCalendars,
    noCalendars,
    accessRequired,
    calendarState,
    scheduleState,
    retry,
  } = calendars;
  const ends = visible.map((event) => eventSpan(event).end.getTime());
  const today = startOfDay(new Date(now));
  const showsToday = days.some((day) => day.getTime() === today.getTime());
  const eventLink = (event: CalendarEventSummary) => ({
    intent: {
      organizationId,
      kind: "calendar_event" as const,
      id: event.entityId,
      enabled: event.entityId !== eventId,
    },
    ...linkOptions({
      to: "/calendar",
      search: (previous) => ({
        ...previous,
        workspaceId: organizationId,
        section: undefined,
        view,
        date,
        eventId: event.entityId,
      }),
      resetScroll: false,
    }),
  });
  const title = noCalendars ? "Calendar" : calendarTitle(navigation, now);
  const grid = { days, events: visible, now, selectedEventId: eventId, eventLink };
  return (
    <>
      {!mobile && hasCalendars && (
        <PageSidebar aria-label="Calendar" minWidth={256} data-calendar-sidebar="">
          <PageSidebarHeader title="Calendar" />
          <PageSidebarContent>
            <div className="flex justify-center">
              <Calendar
                key={formatDateOnly(anchor)}
                mode="single"
                required
                defaultMonth={anchor}
                selected={anchor}
                onSelect={pick}
                labels={{
                  labelNext: () => "Browse next month",
                  labelPrevious: () => "Browse previous month",
                }}
              />
            </div>
            <ResourceBoundary
              state={scheduleState}
              name="the day's schedule"
              variant="inline"
              loading={<LoadingState label="Loading schedule" rows={3} />}
              onRetry={retry}
            >
              {() =>
                accessRequired ? (
                  <ContentNotice variant="inline" title="Reconnect your calendar to see events." />
                ) : (
                  <CalendarDaySchedule {...grid} anchor={anchor} />
                )
              }
            </ResourceBoundary>
          </PageSidebarContent>
        </PageSidebar>
      )}
      <PageContent data-calendar-canvas="">
        <ChangeClock times={ends} onTick={setNow} />
        <Tabs
          variant="line"
          listLayout="fill"
          contentLayout="column"
          value={view}
          onValueChange={changeView}
          layout="fill"
        >
          <PageBody
            variant="pane"
            header={
              <CalendarHeader
                navigation={navigation}
                calendars={calendars}
                title={title}
                today={today}
              />
            }
          >
            <TabsContent
              value={view}
              {...(mobile && { role: "region", "aria-label": title, "aria-labelledby": undefined })}
            >
              {strip && hasCalendars && (
                <ScheduleStrip
                  {...grid}
                  days={strip}
                  anchor={anchor}
                  pick={pick}
                  shift={(direction) => search({ date: shiftAnchor("week", anchor, direction) })}
                />
              )}
              <ResourceBoundary
                state={calendarState}
                name="your calendar"
                loading={
                  <div className="p-6">
                    <LoadingState label="Loading events" rows={5} />
                  </div>
                }
                onRetry={retry}
              >
                {() => {
                  if (!hasCalendars)
                    return (
                      <ContentNotice
                        icon={CalendarDays}
                        title="No calendars connected"
                        description="Calendars sync read-only."
                        action={
                          <SettingsLink>
                            <Plus aria-hidden />
                            Connect a calendar
                          </SettingsLink>
                        }
                      />
                    );
                  if (view === "week" || view === "day")
                    return <CalendarWeek {...grid} anchor={anchor} />;
                  if (view === "month")
                    return (
                      <CalendarMonth
                        {...grid}
                        mobile={mobile}
                        anchor={anchor}
                        pick={
                          mobile
                            ? pick
                            : (day) => search({ view: "day", date: formatDateOnly(day) })
                        }
                      />
                    );
                  const keepDay = showsToday ? today : undefined;
                  return (
                    <div
                      key={anchor.getTime()}
                      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
                    >
                      <CalendarAgenda {...grid} keep={mobile ? anchor : keepDay} />
                    </div>
                  );
                }}
              </ResourceBoundary>
            </TabsContent>
          </PageBody>
        </Tabs>
      </PageContent>
      <CalendarEventPanel
        eventId={eventId}
        now={now}
        onClose={() => dismiss({ eventId: undefined })}
      />
    </>
  );
}

function calendarTitle(
  { view, days, anchor, mobile }: ReturnType<typeof useCalendarNavigation>,
  now: number,
) {
  if (view === "agenda" && !mobile) return formatDateRange(days[0]!, days.at(-1)!, now);
  return formatMonthYear(view === "week" ? days[3]! : anchor, mobile ? "short" : "long");
}

function CalendarHeader({
  navigation,
  calendars,
  title,
  today,
}: {
  navigation: ReturnType<typeof useCalendarNavigation>;
  calendars: ReturnType<typeof useCalendarEvents>;
  title: string;
  today: Date;
}) {
  const { mobile, view, period, search, anchor, changeView } = navigation;
  const { hasCalendars, noCalendars } = calendars;
  const iconSize = mobile ? "icon-touch" : "icon-sm";
  const unit = period === "agenda" ? "two weeks" : period;
  const arrows = (
    <div role="group" aria-label="Change period" className="flex gap-0.5">
      {steps.map(({ label, direction, icon: Icon }) => (
        <IconAction
          key={label}
          label={`${label} ${unit}`}
          size={iconSize}
          onClick={() => search({ date: shiftAnchor(period, anchor, direction) })}
        >
          <Icon />
        </IconAction>
      ))}
    </div>
  );
  const mobileTitle = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Pressable>
          <span className="flex min-h-11 flex-col items-start justify-center">
            {title}
            <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
              <span className="sr-only">Calendar view:</span>
              {viewOptions.find((item) => item.value === view)?.label}
              <ChevronDown aria-hidden className="size-3.5" />
            </span>
          </span>
        </Pressable>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label="Calendar view">
        <DropdownMenuRadioGroup value={view} onValueChange={changeView}>
          {viewOptions.map(({ value, label }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const isToday = isSameDay(anchor, today);
  const todayButton = (
    <Button
      variant="outline"
      size="sm"
      disabled={isToday}
      onClick={() => search({ date: undefined })}
    >
      Today
    </Button>
  );
  return (
    <>
      <PageHeader
        variant="pane"
        mobileSearch
        title={mobile && hasCalendars ? mobileTitle : title}
        actions={
          <>
            {!mobile && !noCalendars && todayButton}
            {!noCalendars && arrows}
            <ActionTooltip label="Calendar settings">
              <SettingsLink variant="ghost" size={iconSize} aria-label="Calendar settings">
                <Settings aria-hidden />
              </SettingsLink>
            </ActionTooltip>
          </>
        }
      />
      <CalendarToolbar
        navigation={navigation}
        calendars={calendars}
        todayButton={!isToday && todayButton}
      />
    </>
  );
}

function CalendarToolbar({
  navigation,
  calendars,
  todayButton,
}: {
  navigation: ReturnType<typeof useCalendarNavigation>;
  calendars: ReturnType<typeof useCalendarEvents>;
  todayButton: ReactNode;
}) {
  const { mobile, hidden, setHidden } = navigation;
  const { health, calendarGroups, hasCalendars, noCalendars } = calendars;
  if (!health && noCalendars) return null;
  const tabList = (
    <TabsList aria-label="Calendar view">
      {viewOptions.map(({ value, label }) => (
        <TabsTrigger key={value} value={value}>
          {label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
  return (
    <PageToolbar
      variant="pane"
      filters={
        hasCalendars && (
          <FilterBar
            aria-label="Calendar filters"
            clearable={!mobile}
            fields={calendarFilterFields(calendarGroups, hidden)}
            value={visibleCalendarsValue(hidden, calendarGroups)}
            onValueChange={(value) => setHidden(hiddenCalendarsFrom(value, calendarGroups))}
          />
        )
      }
      actions={
        mobile
          ? hasCalendars && todayButton
          : !noCalendars && <div className="grid h-8">{tabList}</div>
      }
    >
      {health && <CalendarHealthChip health={health} mobile={mobile} />}
    </PageToolbar>
  );
}
