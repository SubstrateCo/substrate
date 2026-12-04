import { Link, linkOptions } from "@tanstack/react-router";

import type { ComponentProps, ReactNode } from "react";

import { CalendarAgenda } from "./calendar-agenda";
import { CalendarFilter, CalendarFilterBar } from "./calendar-filter";
import { CalendarToolbar } from "./calendar-toolbar";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { CalendarGroup } from "@/lib/calendar/groups";
import type { CalendarHealth } from "@/lib/calendar/health";
import { calendarSettingsLink } from "@/lib/navigation/record-links";
import { CalendarDays, ChevronDown, Plus, Settings, TriangleAlert } from "lucide-react";

export type CalendarSection = "calendar" | "settings";
export type CalendarBodyState = "loading" | "error" | "no-calendars" | "ready";

const sections = [
  { value: "calendar", label: "Calendar", icon: CalendarDays },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

function SettingsLink({ children, ...props }: Omit<ComponentProps<typeof Button>, "asChild">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Button {...props} asChild>
      <Link {...calendarSettingsLink(organizationId)}>{children}</Link>
    </Button>
  );
}

/** The Calendar app frame: the section links, the calendar list, and one section's content. */
export function CalendarWorkspaceView({
  section,
  calendars,
  children,
  aside,
}: {
  section: CalendarSection;
  /** The calendar list to filter by, in the calendar section. */
  calendars?: ComponentProps<typeof CalendarFilter>;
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
        </PageSidebarContent>
      </PageSidebar>
      <PageContent className="@container">{children}</PageContent>
      {aside}
    </PageLayout>
  );
}

/** The calendar section: toolbar, filters, sync health, and the selected view. */
export function CalendarEventsView({
  state,
  onRetry,
  calendarGroups,
  hidden,
  onHiddenChange,
  toolbar,
  health,
  body,
}: {
  state: CalendarBodyState;
  onRetry: () => void;
  calendarGroups: readonly CalendarGroup[];
  hidden: ReadonlySet<string>;
  onHiddenChange: (hidden: ReadonlySet<string>) => void;
  toolbar: ComponentProps<typeof CalendarToolbar>;
  health: CalendarHealth | null;
  body: ReactNode;
}) {
  return (
    <>
      <CalendarToolbar {...toolbar} />
      {calendarGroups.length > 0 && (
        <div className="hidden md:contents">
          <CalendarFilterBar
            groups={calendarGroups}
            hidden={hidden}
            onHiddenChange={onHiddenChange}
          />
        </div>
      )}
      {health && (
        <div className="shrink-0 px-4 pt-3">
          <InlineNotice
            icon={TriangleAlert}
            tone="warning"
            action={
              <SettingsLink variant="outline" size="sm">
                {health.action}
              </SettingsLink>
            }
          >
            {health.message}
          </InlineNotice>
        </div>
      )}
      <CalendarStateBody state={state} onRetry={onRetry} body={body} />
    </>
  );
}

function CalendarStateBody({
  state,
  onRetry,
  body,
}: {
  state: CalendarBodyState;
  onRetry: () => void;
  body: ReactNode;
}) {
  if (state === "error")
    return <ErrorState title="Couldn’t load your calendar" onRetry={onRetry} />;
  if (state === "loading")
    return (
      <div className="p-6">
        <LoadingState label="Loading events" rows={5} />
      </div>
    );
  if (state === "no-calendars")
    return (
      <ContentNotice
        icon={CalendarDays}
        title="No calendars connected"
        description="Connect your Google Calendar to see your meetings here. Calendars sync read-only."
        action={
          <SettingsLink>
            <Plus aria-hidden />
            Connect a calendar
          </SettingsLink>
        }
      />
    );
  return body;
}

export function CalendarAgendaBody(props: ComponentProps<typeof CalendarAgenda>) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {props.days.length > 0 ? (
        <CalendarAgenda {...props} />
      ) : (
        <ContentNotice
          icon={CalendarDays}
          title="Nothing scheduled"
          description="No events in these two weeks. Hidden calendars are not shown."
        />
      )}
    </div>
  );
}
