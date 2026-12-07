import type {
  CalendarAccountView,
  CalendarSyncStatus,
  CalendarView,
} from "@substrate/contracts/calendar";
import type { CalendarAccountActions } from "@substrate/contracts/calendar/view/account-actions";
import {
  calendarActions,
  canSyncNow,
  pastYearAvailable,
  providerLabels,
  syncingLabel,
  syncStatusLabels,
  syncSummary,
  type StatusTone,
} from "@substrate/contracts/calendar/view/labels";
import { accountAccess, accountAccessMessage } from "@substrate/contracts/calendar/view/reconnect";
import { formatShortDate } from "@substrate/contracts/format/date";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { useState } from "react";
import { View } from "react-native";

import { CalendarColorDot } from "../calendar-color";
import { ProviderIcon } from "../provider-icon";
import { Tag } from "@/components/agent-work/work-ui";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { ActionSheet, type SheetAction } from "@/features/records/ui/sheet";
import { cn } from "@/lib/utils";
import {
  Check,
  CircleAlert,
  CirclePause,
  Clock,
  Ellipsis,
  Pause,
  Plus,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
  Unlink,
  type LucideIcon,
} from "lucide-react-native";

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
  reauth_required: CirclePause,
};

/** One linked account and its calendars, as the web settings card. */
export function CalendarAccountCard({
  account,
  now,
  pendingCalendarId,
  syncingAccount,
  reconnecting,
  outcome,
  actions,
}: {
  account: CalendarAccountView;
  now: number;
  pendingCalendarId: string | null;
  syncingAccount: boolean;
  reconnecting: boolean;
  /** How the latest reconnect returned. The account's own notice reports lost access. */
  outcome: GoogleLinkOutcome | null;
  actions: CalendarAccountActions;
}) {
  const [menu, setMenu] = useState(false);
  const provider = providerLabels[account.provider];
  const name = account.email ?? `${provider} account`;
  const access = accountAccess(account);
  const needsAccess = access !== "ok";
  const syncable = account.calendars.filter(canSyncNow);
  const count = `${account.calendars.length} ${account.calendars.length === 1 ? "calendar" : "calendars"}`;
  return (
    <View
      accessibilityLabel={name}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <View className="gap-3 px-5 py-4">
        <View className="flex-row items-center gap-3">
          <View className="size-9 items-center justify-center rounded-lg bg-muted">
            <ProviderIcon provider={account.provider} />
          </View>
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="text-sm font-semibold" accessibilityRole="header">
              {name}
            </Text>
            <Text className="text-xs text-muted-foreground">
              {needsAccess
                ? `${provider} Calendar · ${count}, not syncing`
                : `${provider} Calendar · ${count} connected`}
            </Text>
          </View>
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          {syncable.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              disabled={syncingAccount || syncable.every((calendar) => calendar.syncing)}
              onPress={() => actions.onSyncAccount(account)}
            >
              <Icon as={RefreshCw} className="size-4 text-foreground" />
              <Text>{syncingAccount ? "Syncing…" : "Sync now"}</Text>
            </Button>
          ) : null}
          {!needsAccess ? (
            <Button variant="outline" size="sm" onPress={() => actions.onAddCalendars(account)}>
              <Icon as={Plus} className="size-4 text-foreground" />
              <Text>Add calendars</Text>
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={`More actions for ${name}`}
            onPress={() => setMenu(true)}
          >
            <Icon as={Ellipsis} className="size-4 text-foreground" />
          </Button>
        </View>
        {needsAccess ? (
          <View className="gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
            <View className="flex-row gap-2">
              <Icon as={TriangleAlert} className="mt-0.5 size-4 text-warning" />
              <Text className="flex-1 text-sm">
                {accountAccessMessage(access, provider, outcome)}
              </Text>
            </View>
            <Button
              size="sm"
              className="self-start"
              disabled={reconnecting}
              onPress={actions.onReconnectAccess}
            >
              <Icon as={RotateCcw} className="size-4 text-primary-foreground" />
              <Text>{reconnecting ? "Opening…" : `Reconnect ${provider}`}</Text>
            </Button>
          </View>
        ) : null}
      </View>
      {account.calendars.length > 0 ? (
        <View accessibilityLabel={`Calendars from ${name}`}>
          {account.calendars.map((calendar) => (
            <CalendarRow
              key={calendar.entityId}
              calendar={calendar}
              now={now}
              pending={pendingCalendarId === calendar.entityId}
              actions={actions}
            />
          ))}
        </View>
      ) : (
        <Text className="border-t border-border px-5 py-4 text-sm text-muted-foreground">
          No calendars connected from this account yet
        </Text>
      )}
      {menu ? (
        <ActionSheet
          title={name}
          onClose={() => setMenu(false)}
          actions={[
            {
              label: "Remove account",
              destructive: true,
              onPress: () => actions.onRemoveAccount(account),
            },
          ]}
        />
      ) : null}
    </View>
  );
}

/** One calendar: its sync state, its interactions switch and its menu. */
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
  const [menu, setMenu] = useState(false);
  const live = calendar.syncStatus !== "disconnected";
  const summary = syncSummary(calendar, now);
  const allowed = calendarActions(calendar);
  const { label, tone } = calendar.syncing ? syncingLabel : syncStatusLabels[calendar.syncStatus];
  const statusIcon =
    calendar.syncing || tone === "working"
      ? undefined
      : (toneIcons[tone] ?? neutralIcons[calendar.syncStatus]);
  const on = calendar.recordsInteractions;
  const menuActions: SheetAction[] = actions
    ? [
        ...(allowed.sync
          ? [
              {
                label: "Sync now",
                disabled: calendar.syncing,
                onPress: () => actions.onSync(calendar),
              },
            ]
          : []),
        ...(allowed.pause
          ? [{ label: "Pause sync", onPress: () => actions.onPause(calendar, true) }]
          : []),
        ...(allowed.resume
          ? [{ label: "Resume sync", onPress: () => actions.onPause(calendar, false) }]
          : []),
        ...(allowed.disconnect
          ? [
              {
                label: "Disconnect calendar",
                destructive: true,
                onPress: () => actions.onDisconnect(calendar),
              },
            ]
          : []),
      ]
    : [];
  return (
    <View accessibilityLabel={calendar.name} className="gap-3 border-t border-border px-5 py-4">
      <View className="flex-row items-center gap-2">
        <CalendarColorDot color={calendar.color} />
        <Text numberOfLines={1} className="min-w-0 shrink text-sm font-medium">
          {calendar.name}
        </Text>
        {calendar.isPrimary ? <Tag label="Primary" /> : null}
        <View className="flex-1" />
        {actions && live ? (
          <Button
            variant="ghost"
            size="icon"
            disabled={pending}
            accessibilityLabel={`Actions for ${calendar.name}`}
            onPress={() => setMenu(true)}
          >
            <Icon as={Ellipsis} className="size-4 text-foreground" />
          </Button>
        ) : null}
      </View>
      <View className="gap-1.5">
        <Tag label={label} tone={tone === "neutral" ? "default" : tone} icon={statusIcon} />
        <Text
          className={cn(
            "text-xs",
            summary.tone === "warning" ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {summary.text}
        </Text>
        {summary.detail ? (
          <Text className="text-xs text-muted-foreground">{summary.detail}</Text>
        ) : null}
        {actions && allowed.reconnect ? (
          <InlineAction
            label="Reconnect"
            disabled={pending}
            onPress={() => actions.onReconnect(calendar)}
          />
        ) : null}
      </View>
      {actions && live ? (
        <View className="flex-row items-start gap-3">
          <Switch
            checked={on}
            disabled={pending}
            onCheckedChange={(value) => actions.onRecordsInteractions(calendar, value)}
            accessibilityLabel="Create contacts and interactions"
          />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-xs text-muted-foreground">
              <Text className="text-xs font-medium text-foreground">
                Contacts and interactions:{" "}
              </Text>
              {on ? `Since ${formatShortDate(calendar.interactionsFrom, now)}` : "Off"}
            </Text>
            {pastYearAvailable(calendar, now) ? (
              <InlineAction
                label="Include the past year"
                disabled={pending}
                onPress={() => actions.onBackfill(calendar)}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      {menu ? (
        <ActionSheet title={calendar.name} actions={menuActions} onClose={() => setMenu(false)} />
      ) : null}
    </View>
  );
}

function InlineAction({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  // The web's extra-small link button; native has no xs size, so it is a text link.
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={cn("self-start py-1", disabled && "opacity-50")}
    >
      <Text className="text-xs font-medium text-primary">{label}</Text>
    </Pressable>
  );
}
