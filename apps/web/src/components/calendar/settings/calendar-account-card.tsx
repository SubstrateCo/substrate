import type {
  CalendarAccountView,
  CalendarSyncStatus,
  CalendarView,
} from "@substrate/contracts/calendar";
import { formatFullTimestamp, formatShortDate } from "@substrate/contracts/format/date";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { useId, type ReactNode } from "react";

import { CalendarColorDot } from "../calendar-color";
import { ProviderIcon } from "../provider-icon";
import { ReconnectBrowserNotice } from "./reconnect-browser-notice";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import { Switch } from "@/components/ui/switch";
import {
  calendarActions,
  canSyncNow,
  pastYearAvailable,
  providerLabels,
  syncingLabel,
  syncStatusLabels,
  syncSummary,
  type StatusTone,
} from "@/lib/calendar/labels";
import { accountAccess, type AccountAccess } from "@/lib/calendar/reconnect";
import { cn } from "cn";
import {
  Check,
  CircleAlert,
  CirclePause,
  Clock,
  Ellipsis,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
  Unlink,
  type LucideIcon,
} from "lucide-react";

export interface CalendarAccountActions {
  onRecordsInteractions: (calendar: CalendarView, value: boolean) => void;
  onPause: (calendar: CalendarView, paused: boolean) => void;
  onSync: (calendar: CalendarView) => void;
  onBackfill: (calendar: CalendarView) => void;
  onDisconnect: (calendar: CalendarView) => void;
  onReconnect: (calendar: CalendarView) => void;
  onSyncAccount: (account: CalendarAccountView) => void;
  onAddCalendars: (account: CalendarAccountView) => void;
  onRemoveAccount: (account: CalendarAccountView) => void;
  onReconnectAccess: () => void;
  onCancelReconnect: () => void;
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

const toneIcons: Partial<Record<StatusTone, LucideIcon>> = {
  success: Check,
  warning: TriangleAlert,
  destructive: CircleAlert,
};

/** Neutral statuses share a tone, so each names itself with its own icon. */
const neutralIcons: Partial<Record<CalendarSyncStatus, LucideIcon>> = {
  pending: Clock,
  paused: Pause,
  disconnected: Unlink,
  // The account's notice carries the warning and the fix; each row only says it stopped.
  reauth_required: CirclePause,
};

function accessMessage(access: AccountAccess, provider: string, outcome: GoogleLinkOutcome | null) {
  if (outcome === "failed")
    return `${provider} didn’t finish connecting, so nothing changed. Reconnect and allow access to your calendars.`;
  if (access === "missing_scope")
    return "This account was linked without calendar access. Reconnect to choose calendars.";
  if (outcome === "connected")
    return `${provider} still isn’t sharing these calendars. Reconnect with this account and allow access to your calendars.`;
  return `${provider} stopped sharing these calendars with Substrate, so they aren’t syncing. Reconnect to resume.`;
}

export function CalendarAccountCard({
  account,
  now,
  pendingCalendarId,
  syncingAccount,
  reconnecting,
  reconnect,
  actions,
}: {
  account: CalendarAccountView;
  now: number;
  pendingCalendarId: string | null;
  syncingAccount: boolean;
  reconnecting: boolean;
  /**
   * Where the latest reconnect stands: in the browser, or how it returned. The account's own
   * notice reports it, so lost access never shows two warnings.
   */
  reconnect: "browser" | GoogleLinkOutcome | null;
  actions: CalendarAccountActions;
}) {
  const id = useId();
  const provider = providerLabels[account.provider];
  const name = account.email ?? `${provider} account`;
  const access = accountAccess(account);
  const needsAccess = access !== "ok";
  const syncable = account.calendars.filter(canSyncNow);
  const count = `${account.calendars.length} ${account.calendars.length === 1 ? "calendar" : "calendars"}`;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="min-w-0 overflow-hidden rounded-xl border bg-card"
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
            <ProviderIcon provider={account.provider} />
          </div>
          <div className="min-w-0">
            <Heading level={3} id={`${id}-title`} className="truncate" title={name}>
              {name}
            </Heading>
            <p className="text-xs text-muted-foreground">
              {needsAccess
                ? `${provider} Calendar · ${count}, not syncing`
                : `${provider} Calendar · ${count} connected`}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {syncable.length > 0 && (
            <PendingButton
              variant="outline"
              size="sm"
              pending={syncingAccount}
              disabled={syncable.every((calendar) => calendar.syncing)}
              onClick={() => actions.onSyncAccount(account)}
            >
              <RefreshCw aria-hidden />
              Sync now
            </PendingButton>
          )}
          {!needsAccess && (
            <Button variant="outline" size="sm" onClick={() => actions.onAddCalendars(account)}>
              <Plus aria-hidden />
              Add calendars
            </Button>
          )}
          <DropdownMenu>
            <ActionTooltip label="More actions">
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${name}`}>
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
            </ActionTooltip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => actions.onRemoveAccount(account)}
              >
                <Unlink />
                Remove account
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {needsAccess && (
        <div className="px-5 pb-4">
          {reconnect === "browser" ? (
            <ReconnectBrowserNotice
              provider={provider}
              pending={reconnecting}
              onRetry={actions.onReconnectAccess}
              onCancel={actions.onCancelReconnect}
            />
          ) : (
            <InlineNotice
              icon={TriangleAlert}
              tone="warning"
              action={
                <PendingButton size="sm" pending={reconnecting} onClick={actions.onReconnectAccess}>
                  <RotateCcw aria-hidden />
                  {`Reconnect ${provider}`}
                </PendingButton>
              }
            >
              {accessMessage(access, provider, reconnect)}
            </InlineNotice>
          )}
        </div>
      )}
      {account.calendars.length > 0 && (
        /* Column titles above the calendar rows, shown when the rows sit side by side. */
        <div
          aria-hidden="true"
          className="hidden grid-cols-12 gap-x-4 border-t bg-inset px-5 py-2 text-xs font-medium text-muted-foreground @2xl:grid"
        >
          <span className={columns.name}>Calendar</span>
          <span className={columns.sync}>Sync</span>
          <span className={columns.interactions}>Contacts and interactions</span>
        </div>
      )}
      {account.calendars.length > 0 ? (
        <ul aria-label={`Calendars from ${name}`} className="divide-y border-t">
          {account.calendars.map((calendar) => (
            <CalendarRow
              key={calendar.entityId}
              calendar={calendar}
              now={now}
              pending={pendingCalendarId === calendar.entityId}
              actions={actions}
            />
          ))}
        </ul>
      ) : (
        <div className="border-t px-5 py-4">
          <ContentNotice variant="inline" title="No calendars connected from this account yet" />
        </div>
      )}
    </section>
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
  actions?: CalendarAccountActions;
}) {
  const id = useId();
  const live = calendar.syncStatus !== "disconnected";
  const summary = syncSummary(calendar, now);
  const allowed = calendarActions(calendar);
  const { label, tone } = calendar.syncing ? syncingLabel : syncStatusLabels[calendar.syncStatus];
  const StatusIcon =
    calendar.syncing || tone === "working"
      ? undefined
      : (toneIcons[tone] ?? neutralIcons[calendar.syncStatus]);
  const on = calendar.recordsInteractions;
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
      <div className={cn("min-w-0 space-y-1.5", columns.sync)}>
        <Tag
          tone={tone === "neutral" ? "default" : tone}
          icon={StatusIcon && <StatusIcon aria-hidden="true" className="size-3 shrink-0" />}
          className="shrink-0"
        >
          {label}
        </Tag>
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
        {actions && allowed.reconnect && (
          <InlineAction disabled={pending} onClick={() => actions.onReconnect(calendar)}>
            Reconnect
          </InlineAction>
        )}
      </div>
      {actions && live && (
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
      )}
      {actions && live && (
        <div className={columns.menu}>
          <DropdownMenu>
            <ActionTooltip label={`Actions for ${calendar.name}`}>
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
            </ActionTooltip>
            <DropdownMenuContent align="end">
              {allowed.sync && (
                <DropdownMenuItem
                  disabled={calendar.syncing}
                  onSelect={() => actions.onSync(calendar)}
                >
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
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => actions.onDisconnect(calendar)}
                  >
                    <Unlink />
                    Disconnect calendar
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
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
