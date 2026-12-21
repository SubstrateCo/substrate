import type { CalendarSyncStatus, CalendarView } from "@substrate/contracts/calendar";

import { useId, useState } from "react";

import { CalendarColorDot } from "../calendar-color";
import type { CalendarAccountActions } from "./calendar-account-card";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import {
  calendarActions,
  pastYearAvailable,
  syncingLabel,
  syncStatusLabels,
  syncSummary,
  type StatusTone,
} from "@/lib/calendar/labels";
import { formatFullTimestamp, formatShortDate } from "@/lib/format/date";
import { cn } from "cn";
import {
  Check,
  ChevronRight,
  CircleAlert,
  CirclePause,
  Clock,
  Pause,
  Play,
  RefreshCw,
  TriangleAlert,
  Unlink,
  type LucideIcon,
} from "lucide-react";

type CalendarRowProps = {
  calendar: CalendarView;
  now: number;
  pending: boolean;
  actions: CalendarAccountActions;
};

const toneIcons: Partial<Record<StatusTone, LucideIcon>> = {
  success: Check,
  warning: TriangleAlert,
  destructive: CircleAlert,
};
const neutralIcons: Partial<Record<CalendarSyncStatus, LucideIcon>> = {
  pending: Clock,
  paused: Pause,
  disconnected: Unlink,
  reauth_required: CirclePause,
};

export function CalendarRow({ calendar, now, pending, actions }: CalendarRowProps) {
  const [open, setOpen] = useState(false);
  const allowed = calendarActions(calendar);
  const { label, tone } = calendar.syncing ? syncingLabel : syncStatusLabels[calendar.syncStatus];
  const StatusIcon = toneIcons[tone] ?? neutralIcons[calendar.syncStatus];
  const status =
    calendar.syncStatus === "active" && !calendar.syncing
      ? syncSummary(calendar, now).text.replace(/^Last synced/, "Synced")
      : label;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Item asChild size="xs" wrap="never">
        <li aria-label={calendar.name}>
          <ItemContent>
            <DialogTrigger asChild>
              <Button variant="row" size="wrap" aria-label={`Settings for ${calendar.name}`}>
                <CalendarColorDot color={calendar.color} />
                <span className="grid min-w-0 flex-1 grid-cols-1 items-center gap-x-4 gap-y-1 @2xl:grid-cols-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium" title={calendar.name}>
                      {calendar.name}
                    </span>
                    {calendar.isPrimary && (
                      <span className="hidden text-xs text-muted-foreground @lg:inline">
                        Primary
                      </span>
                    )}
                  </span>
                  <span
                    className={cn(
                      "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground",
                      tone === "destructive" && "text-destructive",
                      tone === "warning" && "text-warning",
                    )}
                    title={
                      calendar.lastSyncedAt ? formatFullTimestamp(calendar.lastSyncedAt) : undefined
                    }
                  >
                    {calendar.syncing ? (
                      <Spinner />
                    ) : (
                      StatusIcon && <StatusIcon aria-hidden="true" className="size-3 shrink-0" />
                    )}
                    <span className="truncate">{status}</span>
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-3 text-muted-foreground" />
              </Button>
            </DialogTrigger>
          </ItemContent>
          <ItemActions>
            <DropdownMenu>
              <MoreActionsTrigger
                label={`Actions for ${calendar.name}`}
                size="icon-xs"
                disabled={pending}
              />
              <DropdownMenuContent align="end">
                {allowed.sync && (
                  <DropdownMenuItem
                    disabled={calendar.syncing}
                    onSelect={() => actions.onSync([calendar], null)}
                  >
                    <RefreshCw />
                    Sync now
                  </DropdownMenuItem>
                )}
                {(allowed.pause || allowed.resume) && (
                  <DropdownMenuItem
                    onSelect={() => actions.onUpdate(calendar, { paused: allowed.pause })}
                  >
                    {allowed.pause ? <Pause /> : <Play />}
                    {allowed.pause ? "Pause sync" : "Resume sync"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => actions.onDisconnect(calendar)}
                >
                  <Unlink />
                  Remove calendar
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ItemActions>
        </li>
      </Item>
      {open && (
        <CalendarDetails
          calendar={calendar}
          now={now}
          pending={pending}
          actions={actions}
          onClose={() => setOpen(false)}
        />
      )}
    </Dialog>
  );
}

function CalendarDetails({
  calendar,
  now,
  pending,
  actions,
  onClose,
}: CalendarRowProps & { onClose: () => void }) {
  const id = useId();
  const summary = syncSummary(calendar, now);
  const allowed = calendarActions(calendar);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{calendar.name}</DialogTitle>
        <DialogDescription>
          {summary.text}
          {summary.detail && ` · ${summary.detail}`}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {calendar.syncStatus !== "disconnected" && (
          <Field orientation="horizontal" touchTarget="medium">
            <Checkbox
              id={id}
              checked={calendar.recordsInteractions}
              disabled={pending}
              aria-describedby={`${id}-description`}
              onCheckedChange={(checked) =>
                actions.onUpdate(calendar, { recordsInteractions: checked === true })
              }
            />
            <FieldContent>
              <FieldLabel htmlFor={id}>Create contacts and interactions</FieldLabel>
              <FieldDescription id={`${id}-description`}>
                {calendar.recordsInteractions
                  ? `Since ${formatShortDate(calendar.interactionsFrom, now)}`
                  : "Record meetings with external attendees in your workspace."}
              </FieldDescription>
            </FieldContent>
          </Field>
        )}
        {pastYearAvailable(calendar, now) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-xs text-muted-foreground">Import older events</p>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                onClose();
                actions.onBackfill(calendar);
              }}
            >
              Include the past year
            </Button>
          </div>
        )}
        {allowed.reconnect && (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => actions.onReconnect(calendar)}
          >
            Reconnect calendar
          </Button>
        )}
      </DialogBody>
    </DialogContent>
  );
}
