import type { CalendarAccountView, CalendarView } from "@substrate/contracts/calendar";

import { ProviderIcon } from "../provider-icon";
import { CalendarRow } from "./calendar-row";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { SettingsCard } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Heading } from "@/components/ui/heading";
import type { CalendarConnectionState } from "@/lib/calendar/connection-machine";
import { calendarAccountName } from "@/lib/calendar/groups";
import { canSyncNow, providerLabels } from "@/lib/calendar/labels";
import { accountAccess, type AccountAccess } from "@/lib/calendar/reconnect";
import type { CalendarSyncTarget } from "@/queries/calendar/mutations";
import { ArrowUpRight, Plus, RefreshCw, RotateCcw, TriangleAlert, Unlink } from "lucide-react";

export interface CalendarAccountActions {
  onUpdate: (calendar: CalendarView, change: { paused: boolean }) => void;
  onSync: (target: CalendarSyncTarget) => void;
  onBackfill: (calendar: CalendarView) => void;
  onDisconnect: (calendar: CalendarView) => void;
  onReconnect: (calendar: CalendarView) => void;
  onAddCalendars: (account: CalendarAccountView) => void;
  onRemoveAccount: (account: CalendarAccountView) => void;
  onReconnectAccess: () => void;
  onCancelReconnect: () => void;
}

function accessMessage(
  access: AccountAccess,
  provider: string,
  phase: CalendarConnectionState["phase"],
) {
  if (phase === "failed") return `${provider} didn’t finish connecting. Try again.`;
  if (access === "missing_scope")
    return "This account was linked without calendar access. Reconnect to choose calendars.";
  if (phase === "still_lost")
    return `${provider} still isn’t sharing these calendars. Reconnect and allow calendar access.`;
  return `${provider} stopped sharing these calendars. Reconnect to resume sync.`;
}

export function CalendarAccountCard({
  account,
  now,
  pendingCalendarId,
  syncingAccount,
  connectionPhase,
  actions,
}: {
  account: CalendarAccountView;
  now: number;
  pendingCalendarId: string | null;
  syncingAccount: boolean;
  connectionPhase: CalendarConnectionState["phase"];
  actions: CalendarAccountActions;
}) {
  const provider = providerLabels[account.provider];
  const reconnecting = connectionPhase === "opening";
  const name = calendarAccountName(account);
  const access = accountAccess(account);
  const needsAccess = access !== "ok";
  const syncable = account.calendars.filter(canSyncNow);
  const count = `${account.calendars.length} ${account.calendars.length === 1 ? "calendar" : "calendars"}`;
  return (
    <SettingsCard label={name}>
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
            <ProviderIcon provider={account.provider} />
          </div>
          <div className="min-w-0">
            <Heading level={3} title={name}>
              <span className="block truncate">{name}</span>
            </Heading>
            <p className="text-xs text-muted-foreground">{`${provider} · ${count}`}</p>
          </div>
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {!needsAccess && (
            <IconAction
              label="Add calendars"
              variant="outline"
              size="sm"
              onClick={() => actions.onAddCalendars(account)}
            >
              <Plus aria-hidden />
              <span className="hidden @lg:inline">Add calendars</span>
            </IconAction>
          )}
          <DropdownMenu>
            <MoreActionsTrigger label={`More actions for ${name}`} />
            <DropdownMenuContent align="end">
              {syncable.length > 0 && (
                <DropdownMenuItem
                  disabled={syncingAccount || syncable.every((calendar) => calendar.syncing)}
                  onSelect={() =>
                    actions.onSync({
                      kind: "account",
                      accountId: account.credentialAccountId,
                      calendarEntityIds: syncable.map((calendar) => calendar.entityId),
                    })
                  }
                >
                  <RefreshCw />
                  Sync now
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={reconnecting} onSelect={actions.onReconnectAccess}>
                <RotateCcw />
                Reconnect account
              </DropdownMenuItem>
              <DropdownMenuSeparator />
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
      {needsAccess &&
        (connectionPhase === "browser" ? (
          <InlineNotice
            icon={ArrowUpRight}
            action={
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={actions.onCancelReconnect}>
                  Cancel
                </Button>
                <PendingButton
                  variant="outline"
                  size="sm"
                  pending={reconnecting}
                  onClick={actions.onReconnectAccess}
                >
                  Open browser again
                </PendingButton>
              </div>
            }
          >
            Allow calendar access in your browser, then return here.
          </InlineNotice>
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
            {accessMessage(access, provider, connectionPhase)}
          </InlineNotice>
        ))}
      <div className="-mx-4 -mb-4 sm:-mx-5 sm:-mb-5">
        {account.calendars.length > 0 ? (
          <ul aria-label={`Calendars from ${name}`} className="border-t p-1">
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
          <div className="border-t px-4 py-4 sm:px-5">
            <ContentNotice variant="inline" title="No calendars added" />
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
