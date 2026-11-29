import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { linkOptions, useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ComponentProps } from "react";

import { CalendarEventPanel } from "../event/calendar-event-panel";
import { CalendarSettings } from "../settings/calendar-settings";
import { CalendarMonth } from "./calendar-month";
import { CalendarWeek } from "./calendar-week";
import {
  CalendarAgendaBody,
  CalendarEventsView,
  CalendarWorkspaceView,
  type CalendarBodyState,
  type CalendarSection,
} from "./calendar-workspace-view";
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { usePanelReturn } from "@/components/layout/use-panel-return";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/use-now";
import {
  eventRange,
  groupEventsByDay,
  shiftAnchor,
  startOfDay,
  viewAnchor,
  visibleDays,
  type CalendarViewMode,
} from "@/lib/calendar/days";
import { groupCalendarsByAccount } from "@/lib/calendar/groups";
import { calendarHealth } from "@/lib/calendar/health";
import { collapseSharedMeetings } from "@/lib/calendar/shared-meetings";
import { readCalendarView, saveCalendarView } from "@/lib/calendar/view-preference";
import { formatDateOnly, formatDateRange, formatMonthYear } from "@/lib/format/date";
import { calendarEventsOptions, calendarSettingsOptions } from "@/queries/calendar/options";

function useWritePreferredViewToUrl(
  requestedView: CalendarViewMode | undefined,
  preferredView: CalendarViewMode,
) {
  const navigate = useNavigate({ from: "/calendar/" });
  useEffect(() => {
    if (!requestedView)
      void navigate({
        to: "/calendar",
        search: (previous) => ({ ...previous, view: preferredView }),
        replace: true,
        resetScroll: false,
      });
  }, [navigate, requestedView, preferredView]);
}

export function CalendarWorkspace({
  section = "calendar",
  ...props
}: {
  section?: CalendarSection;
  view?: CalendarViewMode;
  date?: string;
  eventId?: string;
}) {
  if (section === "settings")
    return (
      <CalendarWorkspaceView section="settings">
        <CalendarSettings />
      </CalendarWorkspaceView>
    );
  return <CalendarEvents {...props} />;
}

function CalendarEvents({
  view: requestedView,
  date,
  eventId,
}: {
  view?: CalendarViewMode;
  date?: string;
  eventId?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/calendar/" });
  const dismiss = usePanelReturn();
  const [preferredView] = useState(readCalendarView);
  const view = requestedView ?? preferredView;
  useWritePreferredViewToUrl(requestedView, preferredView);
  const now = useNow(true, 60_000);
  const anchor = viewAnchor(date, new Date(now));
  const days = visibleDays(view, anchor);
  const range = eventRange(days);
  const settings = useQuery(calendarSettingsOptions(organizationId));
  const events = useQuery({
    ...calendarEventsOptions(organizationId, range),
    placeholderData: keepPreviousData,
  });
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const calendarGroups = settings.data ? groupCalendarsByAccount(settings.data) : [];
  const accessRequired = isCalendarAccessRequired(events.error);
  let state: CalendarBodyState = "ready";
  if (settings.error || (events.error && !accessRequired)) state = "error";
  else if (!settings.data || (!events.data && !accessRequired)) state = "loading";
  else if (calendarGroups.length === 0) state = "no-calendars";
  // Collapse after the calendar filter, so hiding one copy's calendar still shows the meeting.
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
  const today = startOfDay(new Date(now));
  const showsToday = days.some((day) => day.getTime() === today.getTime());
  const search = (next: { view?: CalendarViewMode; date?: string; eventId?: string }) =>
    void navigate({
      to: "/calendar",
      search: (previous) => ({ ...previous, ...next }),
      resetScroll: false,
    });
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
  return (
    <CalendarWorkspaceView
      section="calendar"
      calendars={{
        groups: calendarGroups,
        hidden,
        onToggle: (calendarEntityId, show) =>
          setHidden((current) => {
            const next = new Set(current);
            if (show) next.delete(calendarEntityId);
            else next.add(calendarEntityId);
            return next;
          }),
      }}
      aside={
        <CalendarEventPanel
          eventId={eventId}
          now={now}
          onClose={() => dismiss({ eventId: undefined })}
        />
      }
    >
      <CalendarEventsView
        state={state}
        onRetry={() => {
          void settings.refetch();
          void events.refetch();
        }}
        calendarGroups={calendarGroups}
        hidden={hidden}
        onHiddenChange={setHidden}
        toolbar={{
          title:
            view !== "agenda"
              ? formatMonthYear(titleDate)
              : formatDateRange(days[0]!, days.at(-1)!, now),
          view,
          showsToday,
          onToday: () => search({ date: undefined }),
          onStep: (direction) => search({ date: shiftAnchor(view, anchor, direction) }),
          onViewChange: (next) => {
            saveCalendarView(next);
            search({ view: next, date: date ? formatDateOnly(anchor) : undefined });
          },
        }}
        health={calendarHealth(settings.data, accessRequired)}
        body={
          <CalendarBody
            view={view}
            days={days}
            events={visible}
            now={now}
            today={showsToday ? today : undefined}
            selectedEventId={eventId}
            eventLink={eventLink}
          />
        }
      />
    </CalendarWorkspaceView>
  );
}

function CalendarBody({
  view,
  today,
  ...grid
}: ComponentProps<typeof CalendarWeek> & {
  view: CalendarViewMode;
  today: Date | undefined;
}) {
  if (view === "week") return <CalendarWeek {...grid} />;
  if (view === "month") return <CalendarMonth {...grid} />;
  return (
    <CalendarAgendaBody
      days={groupEventsByDay(grid.events, grid.days, today)}
      now={grid.now}
      selectedEventId={grid.selectedEventId}
      eventLink={grid.eventLink}
    />
  );
}
