import type { CalendarView } from "@substrate/contracts/calendar";

import { linkOptions } from "@tanstack/react-router";

import { useId, type ReactNode } from "react";

import { CalendarColorDot } from "../calendar-color";
import { ProviderIcon } from "../provider-icon";
import { CalendarEventMeta } from "./calendar-event-chip";
import type { CalendarSection } from "./calendar-sections";
import type { CalendarGridProps } from "./calendar-week";
import { MobileSectionNav } from "@/components/layout/navigation/mobile-section-nav";
import {
  PageContent,
  PageSidebar,
  PageSidebarContent,
  PageSidebarGroupTitle,
  PageSidebarHeader,
  PageSidebarNav,
} from "@/components/layout/page-layout";
import { IntentLink } from "@/components/links/intent-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Item, ItemContent, ItemTitle } from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { addDays, eventSpan, eventTitle, eventWhenLabel } from "@/lib/calendar/events/days";
import type { CalendarGroup } from "@/lib/calendar/groups";
import { calendarSyncHint } from "@/lib/calendar/labels";
import { cn } from "cn";
import {
  CalendarDays,
  ListFilter,
  Pause,
  RefreshCw,
  Settings,
  TriangleAlert,
  Unlink,
} from "lucide-react";

const sections = [
  { value: "calendar", label: "Calendar", icon: CalendarDays },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

const hintIcons = {
  disconnected: Unlink,
  paused: Pause,
  syncing: RefreshCw,
  problem: TriangleAlert,
};

export function CalendarFrame({
  section,
  calendars,
  upcoming,
  picker,
  mobileTitle,
  children,
  aside,
}: {
  section: CalendarSection;
  calendars?: {
    groups: readonly CalendarGroup[];
    hidden: ReadonlySet<string>;
    onToggle: (calendarEntityId: string, visible: boolean) => void;
  };
  upcoming?: CalendarGridProps | false;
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
  const filter = showsCalendars ? <CalendarFilter {...calendars} /> : null;
  return (
    <>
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
              filter && (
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
          {filter}
          {upcoming && <ComingUp {...upcoming} />}
        </PageSidebarContent>
      </PageSidebar>
      <PageContent>{children}</PageContent>
      {aside}
    </>
  );
}

function CalendarFilter({
  groups,
  hidden,
  onToggle,
}: {
  groups: readonly CalendarGroup[];
  hidden: ReadonlySet<string>;
  onToggle: (calendarEntityId: string, visible: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-5">
      {groups.map((group, groupIndex) => (
        <section
          key={group.key}
          aria-labelledby={`${id}-${groupIndex}`}
          className="flex flex-col gap-0.5"
        >
          <PageSidebarGroupTitle id={`${id}-${groupIndex}`}>
            {group.provider ? (
              <ProviderIcon provider={group.provider} />
            ) : (
              <Unlink aria-hidden="true" className="size-4 shrink-0" />
            )}
            <span className="min-w-0 truncate" title={group.label}>
              {group.label}
            </span>
          </PageSidebarGroupTitle>
          <ul className="flex flex-col gap-0.5">
            {group.calendars.map((calendar) => (
              <CalendarFilterRow
                key={calendar.entityId}
                id={`${id}-${calendar.entityId}`}
                calendar={calendar}
                visible={!hidden.has(calendar.entityId)}
                onToggle={(visible) => onToggle(calendar.entityId, visible)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function CalendarFilterRow({
  id,
  calendar,
  visible,
  onToggle,
}: {
  id: string;
  calendar: CalendarView;
  visible: boolean;
  onToggle: (visible: boolean) => void;
}) {
  const hint = calendarSyncHint(calendar);
  const HintIcon = hint ? hintIcons[hint.kind] : undefined;
  const hintId = `${id}-sync`;
  return (
    <li>
      <Label variant="row" htmlFor={id}>
        <Checkbox
          id={id}
          aria-label={calendar.name}
          aria-describedby={hint ? hintId : undefined}
          checked={visible}
          onCheckedChange={(checked) => onToggle(checked === true)}
        />
        <CalendarColorDot color={calendar.color} />
        <span className="min-w-0 flex-1 truncate" title={calendar.name}>
          {calendar.name}
        </span>
        {hint && HintIcon && (
          <span
            id={hintId}
            title={hint.label}
            className={cn(
              "flex shrink-0 text-muted-foreground",
              hint.kind === "problem" && "text-warning",
            )}
          >
            <HintIcon aria-hidden="true" className="size-3.5" />
            <span className="sr-only">{hint.label}</span>
          </span>
        )}
      </Label>
    </li>
  );
}

function ComingUp({ days, events, now, eventLink, selectedEventId }: CalendarGridProps) {
  const until = addDays(days.at(-1)!, 1);
  const next = events
    .filter((event) => {
      if (event.status === "cancelled" || event.selfResponseStatus === "declined" || event.allDay)
        return false;
      const { start, end } = eventSpan(event);
      return end.getTime() > now && start < until;
    })
    .toSorted((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .slice(0, 3);
  if (!next.length) return null;
  return (
    <section className="space-y-2" aria-label="Coming up">
      <PageSidebarGroupTitle>Coming up</PageSidebarGroupTitle>
      {next.map((event) => (
        <Item key={event.entityId} asChild size="xs" variant="outline">
          <IntentLink
            {...eventLink(event)}
            className={event.entityId === selectedEventId ? "bg-row-selected" : "bg-card"}
          >
            <ItemContent>
              <div className="flex min-w-0">
                <ItemTitle>
                  <CalendarColorDot color={event.color} />
                  <span className="truncate">{eventTitle(event.title)}</span>
                </ItemTitle>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {eventWhenLabel(event, now)}
              </span>
              <CalendarEventMeta event={event} compact />
            </ItemContent>
          </IntentLink>
        </Item>
      ))}
    </section>
  );
}
