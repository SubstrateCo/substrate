import type { CalendarEventSummary, CalendarSettingsView } from "@substrate/contracts/calendar";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, linkOptions, useNavigate } from "@tanstack/react-router";

import { useEffect, useId, type ComponentProps, type ReactNode } from "react";

import { CalendarColorDot } from "../calendar-color";
import { CalendarEventPanel } from "../event/calendar-event-panel";
import { CalendarSettings } from "../settings/calendar-settings";
import { CalendarAgenda } from "./calendar-agenda";
import { CalendarFilter } from "./calendar-filter";
import {
  hiddenCalendarsFrom,
  hiddenCalendarsValue,
  type CalendarFilterFieldId,
} from "./calendar-filter-value";
import { CalendarMonth } from "./calendar-month";
import type { CalendarSection } from "./calendar-sections";
import { CalendarWeek } from "./calendar-week";
import { ComingUp } from "./coming-up";
import { ScheduleStrip } from "./schedule-strip";
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FilterBar, type FilterField } from "@/components/filters";
import {
  MobileSectionActions,
  MobileSectionNav,
} from "@/components/layout/navigation/mobile-section-nav";
import {
  PageBody,
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageTabBar,
  PageToolbar,
  PageSidebarNav,
} from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useChangeClock } from "@/hooks/timing/use-change-clock";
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
import { preferences } from "@/lib/device-preferences";
import { formatDateOnly, formatDateRange, formatMonthYear, isSameDay } from "@/lib/format/date";
import { calendarSettingsLink } from "@/lib/navigation/record-links";
import type { ResourceState } from "@/lib/resource-state";
import { calendarEventsOptions, calendarSettingsOptions } from "@/queries/calendar/options";
import {
  CalendarDays,
  ListFilter,
  ChevronLeft,
  ChevronRight,
  Plus,
  Settings,
  TriangleAlert,
} from "lucide-react";

const sections = [
  { value: "calendar", label: "Calendar", icon: CalendarDays },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

const viewOptions = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "agenda", label: "Agenda" },
] as const;

function calendarFilterFields(
  groups: readonly CalendarGroup[],
): FilterField<CalendarFilterFieldId>[] {
  return [
    {
      id: "calendar",
      label: "Calendar",
      icon: CalendarDays,
      kind: "option",
      multiple: true,
      checks: "unchosen",
      operators: ["is not"],
      pluralLabel: "calendars",
      options: groups.flatMap((group) =>
        group.calendars.map((calendar) => ({
          value: calendar.entityId,
          label: calendar.name,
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
}: CalendarEventOptions & {
  section?: CalendarSection;
  link?: GoogleLinkOutcome;
}) {
  if (section === "settings")
    return (
      <CalendarFrame section="settings">
        <CalendarSettings link={link} />
      </CalendarFrame>
    );
  return <CalendarEvents {...props} />;
}

function SettingsLink({ children, ...props }: Omit<ComponentProps<typeof Button>, "asChild">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Button {...props} asChild>
      <Link {...calendarSettingsLink(organizationId)}>{children}</Link>
    </Button>
  );
}

/** A sync problem as a toolbar link to settings; the tooltip and description give the details. */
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

/** The Calendar app frame: the section links, the calendar list, and one section's content. */
function CalendarFrame({
  section,
  calendars,
  upcoming,
  picker,
  mobileTitle,
  children,
  aside,
}: {
  section: CalendarSection;
  /** The calendar list to filter by, in the calendar section. */
  calendars?: ComponentProps<typeof CalendarFilter>;
  upcoming?: ReactNode;
  picker?: ReactNode;
  mobileTitle?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const items = sections.map(({ value, label, icon }) => ({
    key: value,
    label,
    icon,
    link: linkOptions({ to: "/calendar", search: { workspaceId: organizationId, section: value } }),
    current: section === value,
  }));
  const showsCalendars = !!calendars && calendars.groups.length > 0;
  const filter = calendars && <CalendarFilter {...calendars} />;
  return (
    <PageLayout id="calendar" aria-label="Calendar">
      <PageSidebar
        aria-label="Calendar"
        mobileNavigation={
          <MobileSectionNav
            label="Calendar sections"
            current={mobileTitle ?? sections.find((item) => item.value === section)!.label}
            items={items.map(({ icon: Icon, ...item }) => ({
              ...item,
              icon: <Icon aria-hidden="true" />,
            }))}
            actions={
              showsCalendars && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon-touch" aria-label="Calendar sources">
                      <ListFilter aria-hidden />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" aria-label="Calendars">
                    <div className="max-h-64 overflow-y-auto">{filter}</div>
                  </PopoverContent>
                </Popover>
              )
            }
          />
        }
      >
        <PageSidebarHeader title="Calendar" />
        <PageSidebarContent>
          <PageSidebarNav label="Calendar sections" items={items} />
          {picker}
          {showsCalendars && filter}
          {upcoming}
        </PageSidebarContent>
      </PageSidebar>
      <PageContent>{children}</PageContent>
      {aside}
    </PageLayout>
  );
}

const steps = [
  { label: "Previous", direction: -1, icon: ChevronLeft },
  { label: "Next", direction: 1, icon: ChevronRight },
] as const;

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

/** The calendar section: toolbar, filters, sync health, and the selected view. */
function CalendarEvents({
  view: requestedView,
  date,
  eventId,
  hidden: hiddenIds,
}: CalendarEventOptions) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/calendar/" });
  const dismiss = usePanelReturn();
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
  function changeView(next: CalendarViewMode) {
    preferences.calendarView.write(next);
    search({ view: next, date: date ? formatDateOnly(anchor) : undefined });
  }
  // The grid changes at an event's end and at midnight; the week's now line has its own clock.
  const { now, changesAt } = useChangeClock();
  const anchor = viewAnchor(date, new Date(now));
  const days = visibleDays(view, anchor);
  const strip =
    mobile && (view === "agenda" || view === "day") ? visibleDays("week", anchor) : undefined;
  const range = eventRange(strip ? [strip[0]!, view === "day" ? strip[6]! : days.at(-1)!] : days);
  const pick = (day: Date) => search({ date: formatDateOnly(day) });
  const period = strip && view === "agenda" ? "week" : view;
  const step = (direction: 1 | -1) => search({ date: shiftAnchor(period, anchor, direction) });
  const settings = useQuery(calendarSettingsOptions(organizationId));
  const events = useQuery({
    ...calendarEventsOptions(organizationId, range),
    placeholderData: keepPreviousData,
  });
  const calendarGroups = settings.data ? groupCalendarsByAccount(settings.data) : [];
  const accessRequired = isCalendarAccessRequired(events.error);
  const visible = collapseSharedMeetings(
    (events.data ?? []).filter((event) => !hidden.has(event.calendarEntityId)),
    new Set(
      calendarGroups.flatMap((group) =>
        group.calendars
          .filter((calendar) => calendar.isPrimary)
          .map((calendar) => calendar.entityId),
      ),
    ),
  );
  const ends = visible.map((event) => eventSpan(event).end.getTime());
  useEffect(() => changesAt(ends), [changesAt, ends]);
  const today = startOfDay(new Date(now));
  const showsToday = days.some((day) => day.getTime() === today.getTime());
  const keep = showsToday ? today : undefined;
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
  const titleDate = view === "week" ? days[3]! : anchor;
  const unit = period === "agenda" ? "two weeks" : period;
  const health = calendarHealth(settings.data, accessRequired);
  const noCalendars = !!settings.data && calendarGroups.length === 0;
  let title = "Calendar";
  if (!noCalendars)
    title =
      view !== "agenda" || mobile
        ? formatMonthYear(titleDate)
        : formatDateRange(days[0]!, days.at(-1)!, now);
  const grid = { days, events: visible, now, selectedEventId: eventId, eventLink };
  const body = (
    <ResourceBoundary
      state={calendarResourceState(settings, events, accessRequired)}
      name="your calendar"
      loading={
        <div className="p-6">
          <LoadingState label="Loading events" rows={5} />
        </div>
      }
      onRetry={() => {
        void settings.refetch();
        void events.refetch();
      }}
    >
      {() => {
        if (calendarGroups.length === 0)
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
        if (view === "week" || view === "day") return <CalendarWeek {...grid} anchor={anchor} />;
        if (view === "month")
          return (
            <CalendarMonth
              {...grid}
              mobile={mobile}
              anchor={anchor}
              pick={mobile ? pick : (day) => search({ view: "day", date: formatDateOnly(day) })}
            />
          );
        return (
          <div key={anchor.getTime()} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <CalendarAgenda {...grid} keep={mobile ? anchor : keep} />
          </div>
        );
      }}
    </ResourceBoundary>
  );
  const arrows = (
    <div role="group" aria-label="Change period" className="flex gap-0.5">
      {steps.map(({ label, direction, icon: Icon }) => (
        <IconAction
          key={label}
          label={`${label} ${unit}`}
          size={mobile ? "icon-touch" : "icon-sm"}
          onClick={() => step(direction)}
        >
          <Icon />
        </IconAction>
      ))}
    </div>
  );
  const tabList = (
    <TabsList aria-label="Calendar view">
      {viewOptions.map(({ value, label }) => (
        <TabsTrigger key={value} value={value}>
          {label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
  const todayButton = (
    <Button
      variant="outline"
      size="sm"
      disabled={isSameDay(anchor, today)}
      onClick={() => search({ date: undefined })}
    >
      Today
    </Button>
  );
  return (
    <CalendarFrame
      section="calendar"
      mobileTitle={calendarGroups.length ? title : undefined}
      picker={
        !mobile &&
        calendarGroups.length > 0 && (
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
        )
      }
      upcoming={
        !mobile &&
        showsToday &&
        !events.isPlaceholderData &&
        events.isSuccess &&
        calendarGroups.length > 0 && <ComingUp {...grid} />
      }
      calendars={{
        groups: calendarGroups,
        hidden,
        onToggle: (calendarEntityId, show) => {
          const next = new Set(hidden);
          if (show) next.delete(calendarEntityId);
          else next.add(calendarEntityId);
          setHidden(next);
        },
      }}
      aside={
        <CalendarEventPanel
          eventId={eventId}
          now={now}
          onClose={() => dismiss({ eventId: undefined })}
        />
      }
    >
      <Tabs
        variant="line"
        listLayout="fill"
        contentLayout="column"
        value={view}
        onValueChange={(value) => {
          const option = viewOptions.find((item) => item.value === value);
          if (option) changeView(option.value);
        }}
        layout="fill"
      >
        <PageBody
          variant="pane"
          header={
            mobile ? (
              <>
                {health && <CalendarHealthChip health={health} mobile />}
                {calendarGroups.length > 0 && (
                  <>
                    <MobileSectionActions>{arrows}</MobileSectionActions>
                    <PageTabBar variant="inline">
                      <div className="flex items-center gap-2 px-2">
                        <div className="grid flex-1">{tabList}</div>
                        {!isSameDay(anchor, today) && todayButton}
                      </div>
                    </PageTabBar>
                  </>
                )}
              </>
            ) : (
              <>
                <PageHeader
                  variant="pane"
                  title={title}
                  actions={
                    !noCalendars && (
                      <>
                        {todayButton}
                        {arrows}
                      </>
                    )
                  }
                />
                {(health || !noCalendars) && (
                  <PageToolbar variant="pane">
                    {calendarGroups.length > 0 && (
                      <FilterBar
                        aria-label="Calendar filters"
                        fields={calendarFilterFields(calendarGroups)}
                        value={hiddenCalendarsValue(hidden, calendarGroups)}
                        onValueChange={(value) => setHidden(hiddenCalendarsFrom(value))}
                      />
                    )}
                    {/* In the toolbar, not above the grid, so a late warning never pushes the calendar down. */}
                    {health && <CalendarHealthChip health={health} mobile={mobile} />}
                    {!noCalendars && <div className="grid h-8">{tabList}</div>}
                  </PageToolbar>
                )}
              </>
            )
          }
        >
          <TabsContent value={view}>
            {strip && calendarGroups.length > 0 && (
              <ScheduleStrip
                {...grid}
                days={strip}
                anchor={anchor}
                pick={pick}
                shift={(direction) => search({ date: shiftAnchor("week", anchor, direction) })}
              />
            )}
            {body}
          </TabsContent>
        </PageBody>
      </Tabs>
    </CalendarFrame>
  );
}
