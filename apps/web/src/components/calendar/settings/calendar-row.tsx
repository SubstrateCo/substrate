import type { CalendarView } from "@substrate/contracts/calendar";

import { useId, type ReactNode } from "react";

import { CalendarColorDot } from "../calendar-color";
import { CalendarStatusTag } from "../calendar-status-tag";
import { Tag } from "@/components/feedback/tag";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { calendarActions, pastYearAvailable, syncSummary } from "@/lib/calendar/labels";
import { formatFullTimestamp, formatShortDate } from "@/lib/format/date";
import { cn } from "cn";
import { Ellipsis, Pause, Play, RefreshCw, Unlink } from "lucide-react";

export interface CalendarRowActions {
  onRecordsInteractions: (calendar: CalendarView, value: boolean) => void;
  onPause: (calendar: CalendarView, paused: boolean) => void;
  onSync: (calendar: CalendarView) => void;
  onBackfill: (calendar: CalendarView) => void;
  onDisconnect: (calendar: CalendarView) => void;
  onReconnect: (calendar: CalendarView) => void;
}

/**
 * The calendar table's columns. Below the container breakpoint the row stacks: the name and its
 * menu share the first line, and sync and interactions take full lines under it.
 */
const columns = {
  name: "col-span-10 @2xl:col-span-4",
  sync: "col-span-12 @2xl:col-span-4",
  interactions: "col-span-12 @2xl:col-span-3",
  menu: "col-span-2 col-start-11 row-start-1 justify-self-end @2xl:col-span-1 @2xl:col-start-12",
};

/** Column titles above the calendar rows, shown when the rows sit side by side. */
export function CalendarColumnHeader() {
  return (
    <div
      aria-hidden="true"
      className="hidden grid-cols-12 gap-x-4 border-t bg-inset px-5 py-2 text-xs font-medium text-muted-foreground @2xl:grid"
    >
      <span className={columns.name}>Calendar</span>
      <span className={columns.sync}>Sync</span>
      <span className={columns.interactions}>Contacts and interactions</span>
    </div>
  );
}

export function CalendarRow({
  calendar,
  now,
  pending,
  actions,
}: {
  calendar: CalendarView;
  now: number;
  pending: boolean;
  actions?: CalendarRowActions;
}) {
  const live = calendar.syncStatus !== "disconnected";
  return (
    <li
      aria-label={calendar.name}
      className="grid min-w-0 grid-cols-12 items-start gap-x-4 gap-y-3 px-5 py-4"
    >
      <div className={cn("flex min-w-0 items-center gap-2 pt-0.5", columns.name)}>
        <CalendarColorDot color={calendar.color} />
        <span className="min-w-0 truncate font-medium" title={calendar.name}>
          {calendar.name}
        </span>
        {calendar.isPrimary && <Tag>Primary</Tag>}
      </div>
      <CalendarSync calendar={calendar} now={now} pending={pending} actions={actions} />
      {actions && live && (
        <CalendarInteractions calendar={calendar} now={now} pending={pending} actions={actions} />
      )}
      {actions && live && (
        <div className={columns.menu}>
          <CalendarRowMenu calendar={calendar} pending={pending} actions={actions} />
        </div>
      )}
    </li>
  );
}

function CalendarSync({
  calendar,
  now,
  pending,
  actions,
}: {
  calendar: CalendarView;
  now: number;
  pending: boolean;
  actions?: CalendarRowActions;
}) {
  const summary = syncSummary(calendar, now);
  const reconnect = actions && calendarActions(calendar).reconnect;
  return (
    <div className={cn("min-w-0 space-y-1.5", columns.sync)}>
      <CalendarStatusTag status={calendar.syncStatus} syncing={calendar.syncing} />
      <p
        className={cn(
          "text-xs text-muted-foreground",
          summary.tone === "warning" && "text-foreground",
        )}
        title={calendar.lastSyncedAt ? formatFullTimestamp(calendar.lastSyncedAt) : undefined}
      >
        {summary.text}
        {summary.detail && <span className="block text-muted-foreground">{summary.detail}</span>}
      </p>
      {reconnect && (
        <InlineAction disabled={pending} onClick={() => actions.onReconnect(calendar)}>
          Reconnect
        </InlineAction>
      )}
    </div>
  );
}

function CalendarInteractions({
  calendar,
  now,
  pending,
  actions,
}: {
  calendar: CalendarView;
  now: number;
  pending: boolean;
  actions: CalendarRowActions;
}) {
  const id = useId();
  const on = calendar.recordsInteractions;
  return (
    <div className={cn("flex min-w-0 items-start gap-3", columns.interactions)}>
      <Switch
        aria-label="Create contacts and interactions"
        aria-describedby={`${id}-since`}
        checked={on}
        disabled={pending}
        onCheckedChange={(value) => actions.onRecordsInteractions(calendar, value)}
      />
      <div className="min-w-0 space-y-1 text-xs">
        <p id={`${id}-since`} className="text-muted-foreground">
          <span className="font-medium text-foreground @2xl:hidden">
            Contacts and interactions:{" "}
          </span>
          {on ? `Since ${formatShortDate(calendar.interactionsFrom, now)}` : "Off"}
        </p>
        {pastYearAvailable(calendar, now) && (
          <InlineAction disabled={pending} onClick={() => actions.onBackfill(calendar)}>
            Include the past year
          </InlineAction>
        )}
      </div>
    </div>
  );
}

function InlineAction({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    // The negative margin lines the label up with the text above it.
    <Button variant="link" size="xs" className="-mx-2" disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}

function CalendarRowMenu({
  calendar,
  pending,
  actions,
}: {
  calendar: CalendarView;
  pending: boolean;
  actions: CalendarRowActions;
}) {
  const allowed = calendarActions(calendar);
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={pending}
              aria-label={`Actions for ${calendar.name}`}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{`Actions for ${calendar.name}`}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        {allowed.sync && (
          <DropdownMenuItem disabled={calendar.syncing} onSelect={() => actions.onSync(calendar)}>
            <RefreshCw />
            Sync now
          </DropdownMenuItem>
        )}
        {allowed.pause && (
          <DropdownMenuItem onSelect={() => actions.onPause(calendar, true)}>
            <Pause />
            Pause sync
          </DropdownMenuItem>
        )}
        {allowed.resume && (
          <DropdownMenuItem onSelect={() => actions.onPause(calendar, false)}>
            <Play />
            Resume sync
          </DropdownMenuItem>
        )}
        {allowed.disconnect && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => actions.onDisconnect(calendar)}>
              <Unlink />
              Disconnect calendar
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
