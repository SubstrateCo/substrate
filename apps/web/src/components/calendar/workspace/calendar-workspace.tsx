import type { CalendarEventSummary } from "@substrate/contracts/calendar";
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
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar, type FilterField } from "@/components/filters";
import { OptionSelect } from "@/components/forms/option-select";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useChangeClock } from "@/hooks/timing/use-change-clock";
import { useMediaQuery } from "@/hooks/use-media-query";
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
import {
  formatDateOnly,
  formatDateRange,
  formatMonthYear,
  formatShortMonth,
} from "@/lib/format/date";
import { calendarSettingsLink } from "@/lib/navigation/record-links";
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

const sections = [
  { value: "calendar", label: "Calendar", icon: CalendarDays },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

const viewOptions = [
  { value: "agenda", label: "Agenda" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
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
  children,
  aside,
}: {
  section: CalendarSection;
  /** The calendar list to filter by, in the calendar section. */
  calendars?: ComponentProps<typeof CalendarFilter>;
  upcoming?: ReactNode;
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
            current={sections.find((item) => item.value === section)!.label}
            items={items.map(({ icon: Icon, ...item }) => ({
              ...item,
              icon: <Icon aria-hidden="true" />,
            }))}
            actions={
              showsCalendars && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="selection">
                      Calendars
                      <ChevronDown aria-hidden="true" />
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
          <SidebarNav label="Calendar sections" items={items} />
          {showsCalendars && filter}
          {upcoming}
        </PageSidebarContent>
      </PageSidebar>
      <PageContent className="@container">{children}</PageContent>
      {aside}
    </PageLayout>
  );
}

const steps = [
  { label: "Previous", direction: -1, icon: ChevronLeft },
  { label: "Next", direction: 1, icon: ChevronRight },
] as const;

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
  const mobile = useMediaQuery("(max-width: 767px)");
  const view = requestedView ?? preferences.calendarView.read();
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
  const range = eventRange(days);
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
  const eventLink = (event: CalendarEventSummary) =>
    linkOptions({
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
    });
  const titleDate = view === "week" ? days[3]! : anchor;
  const unit = view === "agenda" ? "two weeks" : view;
  const health = calendarHealth(settings.data, accessRequired);
  const noCalendars = !!settings.data && calendarGroups.length === 0;
  let title = "Calendar";
  if (!noCalendars)
    title =
      view !== "agenda" ? formatMonthYear(titleDate) : formatDateRange(days[0]!, days.at(-1)!, now);
  const grid = { days, events: visible, now, selectedEventId: eventId, eventLink };
  let body: ReactNode;
  if ((settings.error && !settings.data) || (events.error && !accessRequired))
    body = (
      <ErrorState
        title="Couldn’t load your calendar"
        onRetry={() => {
          void settings.refetch();
          void events.refetch();
        }}
      />
    );
  else if (!settings.data || (!events.data && !accessRequired))
    body = (
      <div className="p-6">
        <LoadingState label="Loading events" rows={5} />
      </div>
    );
  else if (calendarGroups.length === 0)
    body = (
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
  else if (view === "week") body = <CalendarWeek {...grid} />;
  else if (view === "month") body = <CalendarMonth {...grid} mobile={mobile} />;
  else
    body = (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <CalendarAgenda {...grid} keep={showsToday ? today : undefined} />
      </div>
    );
  return (
    <CalendarFrame
      section="calendar"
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
      <PageHeader
        variant="pane"
        title={<span className="my-2 block">{title}</span>}
        className="h-auto min-h-12 flex-wrap [&>div:last-child]:max-w-full [&>div:last-child]:shrink"
        actions={
          (health || !noCalendars) && (
            <div className="my-2 flex max-w-full flex-wrap items-center gap-2">
              {/* In the toolbar, not above the grid, so a late warning never pushes the calendar down. */}
              {health && <CalendarHealthChip health={health} mobile={mobile} />}
              {/* A phone shows Today only when it can move, so the range and its controls share a row. */}
              {!noCalendars && !(mobile && showsToday) && (
                <Button
                  variant="outline"
                  size={mobile ? "selection" : "sm"}
                  disabled={showsToday}
                  onClick={() => search({ date: undefined })}
                >
                  Today
                </Button>
              )}
              {!noCalendars && (
                <>
                  <div role="group" aria-label="Change period" className="flex gap-0.5">
                    {steps.map(({ label, direction, icon: Icon }) => (
                      <IconAction
                        key={label}
                        label={`${label} ${unit}`}
                        size={mobile ? "selection" : "icon-sm"}
                        className="min-w-11 md:min-w-0"
                        onClick={() => search({ date: shiftAnchor(view, anchor, direction) })}
                      >
                        <Icon />
                      </IconAction>
                    ))}
                  </div>
                  {mobile ? (
                    <OptionSelect
                      value={view}
                      options={viewOptions}
                      onChange={changeView}
                      trigger={{
                        size: "sm",
                        className: "min-h-11 md:min-h-0",
                        "aria-label": "Calendar view",
                      }}
                    />
                  ) : (
                    <SegmentedControl
                      aria-label="Calendar view"
                      value={view}
                      options={viewOptions}
                      onValueChange={changeView}
                    />
                  )}
                </>
              )}
            </div>
          )
        }
      />
      {calendarGroups.length > 0 && (
        <div className="hidden md:contents">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
            <div className="min-w-0 flex-1">
              <FilterBar
                aria-label="Calendar filters"
                fields={calendarFilterFields(calendarGroups)}
                value={hiddenCalendarsValue(hidden, calendarGroups)}
                onValueChange={(value) => setHidden(hiddenCalendarsFrom(value))}
              />
            </div>
            {view === "month" && (
              <div
                className="hidden gap-1 @min-[40rem]:flex"
                role="group"
                aria-label="Jump to month"
              >
                {[-2, -1, 0, 1, 2].map((offset) => {
                  const month = new Date(anchor.getFullYear(), anchor.getMonth() + offset, 1);
                  return (
                    <Button
                      key={offset}
                      size="sm"
                      variant={offset === 0 ? "accent" : "ghost"}
                      aria-current={offset === 0 ? "true" : undefined}
                      aria-label={formatMonthYear(month)}
                      onClick={() => {
                        if (!offset) return;
                        const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
                        month.setDate(Math.min(anchor.getDate(), last.getDate()));
                        search({ date: formatDateOnly(month) });
                      }}
                    >
                      {formatShortMonth(month)}
                    </Button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
      {body}
    </CalendarFrame>
  );
}
